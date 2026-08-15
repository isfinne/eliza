/**
 * Top-level surface predicates deciding whether App's LoginView, in-chat
 * onboarding, or the auth-probe hold owns the screen, plus the render-time
 * latch that keeps a live onboarding shell mounted across the
 * completion/probe edge (#19325).
 */
import { useState } from "react";

/**
 * Whether onboarding owns the sign-in surface, so App's top-level `LoginView`
 * auth gate must yield.
 *
 * The in-chat first-run conductor seeds the Cloud OAuth block while onboarding
 * runs, so it is the login surface during first-run. App's top-level
 * `LoginView` must NOT also mount then — or the user sees the login widget
 * TWICE during onboarding.
 *
 * The gate was bypassed only for `startupCoordinator.phase ===
 * "first-run-required"`, but the conductor stays active on a SEPARATE signal
 * (`firstRunComplete === false`). When the two disagree — the coordinator has
 * advanced past `first-run-required` while onboarding is still incomplete (e.g.
 * a cloud pick moved startup into a provisioning/hydrating phase while the
 * conductor's cloud-OAuth block is still up) — both login surfaces mounted.
 *
 * Yield whenever EITHER signal says onboarding is active. Only an explicit
 * `firstRunComplete === false` counts as active: a loading (`undefined` / not
 * yet known) or completed (`true`) state must NOT suppress the gate, so a
 * normal unauthenticated session still gets the top-level login.
 */
export function firstRunOwnsLoginSurface(
  coordinatorPhase: string,
  firstRunComplete: boolean | null | undefined,
): boolean {
  return (
    coordinatorPhase === "first-run-required" || firstRunComplete === false
  );
}

/**
 * Whether App's top-level auth gate owns the current surface. A resolved 401
 * may override first-run for real agent backends, but never for the agentless
 * Cloud app origin whose first-run conductor is the Cloud login surface.
 */
export function topLevelAuthGateOwnsSurface(
  coordinatorPhase: string,
  firstRunComplete: boolean | null | undefined,
  authPhase: string,
  isAgentlessCloudOrigin: boolean,
): boolean {
  return (
    !firstRunOwnsLoginSurface(coordinatorPhase, firstRunComplete) ||
    (authPhase === "unauthenticated" && !isAgentlessCloudOrigin)
  );
}

/**
 * Whether the main shell should stay unmounted while the top-level auth probe is
 * still deciding. Returning users with an expired Cloud session can have a
 * persisted agent base in localStorage; mounting the shell before `/api/auth/me`
 * resolves starts agent/status/chat pollers that all 401. First-run still owns
 * its in-chat login surface, so this only applies to normal post-onboarding
 * sessions.
 *
 * `bridgesOnboardingCompletion` covers the one edge where holding is wrong
 * (#19325): in-chat onboarding completes (`firstRunComplete` flips true) while
 * this same probe is still `loading`. The shell is ALREADY mounted then — the
 * conductor ran inside it — so swapping to `StartupScreen` unmounts
 * `ShellControllerProvider` mid-transition and chat remounts at its collapsed
 * default instead of settling FULL → HALF. Holding it gains nothing either:
 * the poller-401 concern above is about mounting a NEW shell, not keeping a
 * live one. The bridge is scoped to that probe only — once it resolves, any
 * later `loading` probe holds the shell exactly as before.
 */
export function authProbeShouldHoldShell(
  coordinatorPhase: string,
  firstRunComplete: boolean | null | undefined,
  authPhase: string,
  bridgesOnboardingCompletion = false,
): boolean {
  return (
    authPhase === "loading" &&
    !bridgesOnboardingCompletion &&
    !firstRunOwnsLoginSurface(coordinatorPhase, firstRunComplete)
  );
}

/**
 * Tracks the #19325 edge for {@link authProbeShouldHoldShell}: true from the
 * render where onboarding completes (`firstRunComplete` false → true) while the
 * auth probe is still `loading`, until that probe leaves `loading`. Uses the
 * adjust-state-during-render pattern because the surface decision consuming it
 * is made in the same render pass — an effect-based latch would only update
 * after `StartupScreen` had already replaced (and unmounted) the live shell.
 */
export function useAuthProbeBridgesOnboardingCompletion(
  firstRunComplete: boolean | null | undefined,
  authPhase: string,
): boolean {
  const [prevFirstRunComplete, setPrevFirstRunComplete] =
    useState(firstRunComplete);
  const [bridging, setBridging] = useState(false);

  if (prevFirstRunComplete !== firstRunComplete) {
    setPrevFirstRunComplete(firstRunComplete);
    if (
      prevFirstRunComplete === false &&
      firstRunComplete === true &&
      authPhase === "loading"
    ) {
      setBridging(true);
    }
  }
  if (bridging && authPhase !== "loading") {
    setBridging(false);
  }
  return bridging && authPhase === "loading";
}

/** Access metadata from GET /api/auth/me 401 bodies. */
export interface RemoteAuthGateAccess {
  mode?: "local" | "session" | "remote" | "bearer";
  passwordConfigured?: boolean;
  ownerConfigured?: boolean;
}

/**
 * Standalone agents (`bun run start`) reached over a private LAN authenticate
 * via a one-time pairing code that mints a bearer token — not the owner
 * password session LoginView expects from app-core.
 */
export function shouldShowRemoteAgentPairingGate(args: {
  reason?: "remote_auth_required" | "remote_password_not_configured";
  access?: RemoteAuthGateAccess;
}): boolean {
  const access = args.access;
  return (
    args.reason === "remote_auth_required" &&
    access?.mode === "remote" &&
    access.passwordConfigured === true &&
    access.ownerConfigured === false
  );
}
