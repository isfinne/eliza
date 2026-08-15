/**
 * Deterministic coverage for the #19325 completion/probe bridge latch. Drives
 * the real hook through renderHook rerenders — the exact sequence App.tsx
 * feeds it — and pins both halves of the contract: the bridge opens only on
 * the onboarding-completes-while-probe-loading edge, and it closes for good
 * once that probe resolves so every later probe holds the shell as before.
 */

// @vitest-environment jsdom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useAuthProbeBridgesOnboardingCompletion } from "./top-level-auth-gate";

// globals: false in vitest.config.ts means @testing-library/react never
// auto-registers cleanup (#19692) — unmount every rendered hook explicitly.
afterEach(() => {
  cleanup();
});

function renderBridge(
  firstRunComplete: boolean | undefined,
  authPhase: string,
) {
  return renderHook(
    ({ frc, phase }: { frc: boolean | undefined; phase: string }) =>
      useAuthProbeBridgesOnboardingCompletion(frc, phase),
    { initialProps: { frc: firstRunComplete, phase: authPhase } },
  );
}

describe("useAuthProbeBridgesOnboardingCompletion", () => {
  it("opens on the completion edge while the probe is loading, then closes when it resolves", () => {
    const { result, rerender } = renderBridge(false, "loading");
    expect(result.current).toBe(false);

    // Onboarding completes while the probe is still in flight — the edge.
    rerender({ frc: true, phase: "loading" });
    expect(result.current).toBe(true);

    // Probe settles: the bridge has done its job and closes.
    rerender({ frc: true, phase: "authenticated" });
    expect(result.current).toBe(false);
  });

  it("holds later ordinary probes: the bridge does not reopen after settling", () => {
    const { result, rerender } = renderBridge(false, "loading");
    rerender({ frc: true, phase: "loading" });
    expect(result.current).toBe(true);
    rerender({ frc: true, phase: "authenticated" });

    // A later re-probe (refetchAuth) goes back to loading — no edge, no bridge.
    rerender({ frc: true, phase: "loading" });
    expect(result.current).toBe(false);
  });

  it("never opens for a returning session that starts already completed", () => {
    const { result, rerender } = renderBridge(true, "loading");
    expect(result.current).toBe(false);
    rerender({ frc: true, phase: "authenticated" });
    expect(result.current).toBe(false);
  });

  it("never opens when completion happens after the probe already resolved", () => {
    const { result, rerender } = renderBridge(false, "authenticated");
    rerender({ frc: true, phase: "authenticated" });
    expect(result.current).toBe(false);
    // Even if a later probe starts, completion did not race it — hold normally.
    rerender({ frc: true, phase: "loading" });
    expect(result.current).toBe(false);
  });

  it("ignores a loading-to-known first-run transition (undefined → true)", () => {
    // firstRunComplete arriving as true from persistence is not an onboarding
    // completion; only an explicit false → true edge counts.
    const { result, rerender } = renderBridge(undefined, "loading");
    rerender({ frc: true, phase: "loading" });
    expect(result.current).toBe(false);
  });
});
