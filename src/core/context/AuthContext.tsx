import {prepareShiftJsa,preparedShiftJsa} from '../services/preparedShiftJsa';
// src/core/context/AuthContext.tsx
// Firebase-backed driver authentication context.
// Replaces the old hardcoded demo auth with real Firebase RTDB auth
// (same system as WB M — drivers/approved/{passcodeHash}).

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { endEtcForSuiteShift, retryEtcEnds } from '../services/etcStart/etcEndDispatch';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getDriverSession,
  revalidateDriverSession,
  clearDriverSession,
  verifyLogin,
  type DriverSession,
  saveDriverSession,
  submitRegistration,
  checkRegistrationStatus,
  completeRegistration,
  firebasePatch,
} from '../services/driverAuth';
import { recordShiftEvent, checkShiftOnResume, saveYardLocation, sendShiftStartToChat, mintShiftId, setCurrentShiftId, setCurrentShiftBinding, clearCurrentShiftId, getCurrentShiftId, observeEnforcementSafety } from '../services/shiftTracking';
import { shouldDivertFromReturn } from '../services/returnDivert';
import { mintReturnAttemptId, isReturnAttemptId } from '../services/workPeriodAuthority/returnAttempt';
import { loadDriverProfile, loadVehicleInfo } from '../services/driverProfile';
import * as Location from 'expo-location';
import { clearSSOLaunchedApps } from '../services/appLauncher';
import { wbDiagLog } from '../services/wbDiagLog';
import type { ShiftAuthorityUiState } from '../services/workPeriodAuthority/postLoginShiftRestoration';
import { createGenerationClock } from '../services/workPeriodAuthority/shiftSessionGuards';
import { classifyCloseOdometerMiles } from '../services/workPeriodAuthority/shiftSessionGuards';
import type { SuiteOdometerReading } from '../services/shiftMileage';
import { runReturnAbandon, createReturnAbandonLatch } from '../services/workPeriodAuthority/returnAbandonFlow';
import { returnStateStore } from '../services/workPeriodAuthority/returnStatePersistence';

/**
 * Best-effort ETC hours-of-service outcome attached to a confirmed Start Shift.
 * `blocksShift: false` is part of the contract: ETC never fails a Suite shift,
 * and an unconfirmed handoff reports 'unknown' rather than fabricating hours.
 */
export type StartShiftEtcOutcome = {
  hos: string;
  gps: string;
  driverText: string;
  blocksShift: false;
};

/**
 * Start Shift always resolves to an explicit { ok } object. `etc` is present
 * only on the enforced path, where the ETC boundary produced an outcome.
 */
export type StartShiftResult = {
  ok: boolean;
  reason?: string;
  etc?: StartShiftEtcOutcome;
};

export interface AuthUser {
  driverId: string;
  displayName: string;
  legalName?: string;
  passcodeHash: string;
  isAdmin: boolean;
  isViewer: boolean;
  role: 'driver' | 'admin' | 'viewer';
  companyId?: string;
  companyName?: string;
  assignedRoutes?: string[];
  defaultPackageId?: string;
}

interface AuthContextType {
  /** The logged-in user (null if not authenticated) */
  user: AuthUser | null;
  /** True while checking SecureStore / revalidating on startup */
  loading: boolean;
  /** Convenience boolean */
  isAuthenticated: boolean;
  /** Whether the driver's shift is currently active (clock running) */
  shiftActive: boolean;
  /** ISO timestamp when shift started (for running timer display) */
  shiftStartTime: string | null;
  /** Whether the driver is in "returning to yard" state (driving back after last job) */
  returningToYard: boolean;
  /** ISO timestamp when return drive started (for elapsed timer) */
  returnDepartTime: string | null;
  /**
   * Server-authoritative shift UI gate (enforced explicit_shift).
   * checking | none | open | unavailable | legacy
   */
  shiftAuthorityUi: ShiftAuthorityUiState;
  /** True while Start Shift claim is in flight (single-flight busy). */
  startShiftBusy: boolean;
  /** Re-run resolveActiveDriverShift under enforced explicit (retry after unavailable). */
  refreshShiftAuthority: () => Promise<void>;
  /** Login with name + passcode. Returns error string or null on success. */
  login: (displayName: string, passcode: string) => Promise<{ success: boolean; error?: string }>;
  /**
   * Start shift — under enforced explicit_shift claims via server callable.
   * Returns ok:false when claim/authority refuses (caller must not launch Pre-Trip).
   * Always returns an explicit { ok } object — never void/undefined success.
   */
  startShift: (packageId?: string, mileage?: SuiteOdometerReading) => Promise<StartShiftResult>;
  /** The active package for this shift (set at shift start) */
  activePackageId: string | null;
  /** Full logout — clears SecureStore session. If shift is active, ends it first. */
  logout: () => Promise<void>;
  /** Start the return-to-yard drive (captures GPS, writes depart_return event) */
  startReturn: () => Promise<import('../services/returnStart').ReturnStartResult>;
  /**
   * Confirm arrival at yard — server close under enforcement.
   * Returns false when close is blocked (invalid odometer, close failure, etc.)
   * so the UI can keep the modal open for retry.
   */
  confirmArrival: (odometerMiles?: number, reading?: SuiteOdometerReading) => Promise<boolean>;
  /** Divert: exit "En Route — The Yard" when a new job is accepted, WITHOUT
   *  recording an arrival or closing the shift. The depart_return event stays
   *  in history (the attempt is preserved); the server shift period remains
   *  open. */
  /**
   * Divert from the return drive ("Back to work"). Returns an explicit outcome:
   * a refused divert must be visible, never a silent no-op — the same failure
   * shape that stranded Return to Yard in v49.
   */
  abandonReturn: () => Promise<import('../services/returnStart').ReturnStartResult>;
  /** Register a new driver (goes to pending state) */
  register: (displayName: string, passcode: string, companyCode: string, legalName?: string) => Promise<{ success: boolean; error?: string }>;
  /** Check registration status */
  checkRegistration: () => Promise<'pending' | 'approved' | 'rejected' | 'none'>;
  /** Complete registration after admin approval */
  completeReg: () => Promise<{ success: boolean; error?: string }>;
  /** Logout with RTDB cascade signal — writes logoutAt so other apps self-logout on foreground */
  logoutWithCascade: () => Promise<void>;
  /** Refresh user session from SecureStore (e.g., after SSO deep link saves session) */
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

function sessionToUser(session: DriverSession): AuthUser {
  return {
    driverId: session.driverId,
    displayName: session.displayName,
    legalName: session.legalName,
    passcodeHash: session.passcodeHash,
    isAdmin: session.isAdmin,
    isViewer: session.isViewer,
    role: session.isAdmin ? 'admin' : session.isViewer ? 'viewer' : 'driver',
    companyId: session.companyId,
    companyName: session.companyName,
    assignedRoutes: session.assignedRoutes,
    defaultPackageId: session.defaultPackageId,
  };
}

/**
 * AsyncStorage keys tied to the current driver session or current shift.
 * Wiped on logout so a fresh login (or the same driver re-logging in) doesn't
 * inherit stale per-shift state. Mirrors WB T's LOGOUT_CLEAR_KEYS list.
 *
 * Intentionally NOT included:
 *   - Legacy odometer keys are no longer read as current shift mileage.
 *     Belongs to the device + driver pairing, survives logout by design.
 *   - '@wb/suite-etc-start/v1' — durable ETC start receipt. A later session
 *     reconciles that same request and must not mint another HOS start.
 */
const LOGOUT_ASYNCSTORAGE_KEYS: readonly string[] = [
  // Pre-shift JSA preview breadcrumb. The Preview-JSA-from-Start-Shift
  // launcher was retired 2026-05-01, but existing installs may still
  // have a stale breadcrumb sitting in AsyncStorage. Clear on logout so
  // the next session starts cold.
  'wellbuilt-jsa-previewed-pre-shift',
  // Per-shift odometer cache (set in ShiftStartModal). Per-shift state,
  // not driver-survival state — wipe on logout.
  'wellbuilt-shift-start-odometer',
  'wellbuilt-shift-start-odometer-v2',
  // Mirror of SecureStore 'shiftStartTime' written by AppSwitcher.tsx
  // for the floating-badge timer. The SecureStore copy is cleared above;
  // the AsyncStorage copy was previously surviving logout.
  'shiftStartTime',
];

/**
 * Write logoutAt signal to RTDB so other WB apps self-logout on next foreground.
 * Replaces the old deep link cascade which launched apps and polluted Android task stack.
 */
async function writeLogoutSignal(passcodeHash: string): Promise<void> {
  try {
    const { getFunctions, httpsCallable } = await import('firebase/functions');
    const { getApp } = await import('firebase/app');
    const fn = httpsCallable(getFunctions(getApp()), 'signalDriverLogout');
    await fn({ logoutAt: Date.now() });
    console.log('[AuthContext] logoutAt signal written via signalDriverLogout');
  } catch (err) {
    console.warn('[AuthContext] Failed to write logoutAt via callable:', err);
    try {
      await firebasePatch(`drivers/approved/${passcodeHash}`, {
        logoutAt: new Date().toISOString(),
      });
    } catch (legacyErr) {
      console.warn('[AuthContext] Failed to write logoutAt:', legacyErr);
    }
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const platformAccountReady=require('../../../modules/wellbuilt-platform/AccountGate').useAccountReady() as boolean;
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(()=>{
    if (!user?.driverId) return;
    return require('../services/driverSettings').settings.observe();
  },[user?.driverId,user?.companyId]);
  const [shiftActive, setShiftActive] = useState(false);
  const [shiftStartTime, setShiftStartTime] = useState<string | null>(null);
  const [returningToYard, setReturningToYard] = useState(false);
  const [returnDepartTime, setReturnDepartTime] = useState<string | null>(null);
  const [activePackageId, setActivePackageId] = useState<string | null>(null);
  /** Default legacy until company enforcement is known. */
  const [shiftAuthorityUi, setShiftAuthorityUi] = useState<ShiftAuthorityUiState>({ kind: 'legacy' });
  const [startShiftBusy, setStartShiftBusy] = useState(false);
  /**
   * Session/authority generation — bumped on login identity, logout, cascade,
   * and provider unmount. Async resolve/claim/refresh must capture and re-check
   * so stale results never mutate a newer session.
   */
  const authorityGenRef = useRef(createGenerationClock());
  const shiftAuthorityRetryAttemptRef = useRef(0);
  const shiftAuthorityRetryInFlightRef = useRef(false);
  const startShiftInFlightRef = useRef(false);
  /**
   * Single-owner latch for the return divert. "Back to work" is a modal button
   * and two taps used to run two concurrent abandonments of the SAME attempt.
   * Held across the whole abandonment (see runReturnAbandon).
   */
  const abandonLatchRef = useRef(createReturnAbandonLatch());
  const bumpAuthorityGeneration = useCallback((reason: string) => {
    const n = authorityGenRef.current.bump(reason);
    console.log(JSON.stringify({ tag: '[shiftAuthority]', event: 'generation.bump', reason, gen: n }));
    return n;
  }, []);

  // Passive ETC reconcile: an existing receipt only. Never creates a start.
  useEffect(() => {
    if (!user?.driverId) return;
    const driverId = user.driverId;
    const companyId = user.companyId ?? null;
    let cancelled = false;
    const reconcile = () => {
      const gen = authorityGenRef.current.current();
      if (cancelled || !authorityGenRef.current.isCurrent(gen)) return;
      if (shiftAuthorityUi.kind === 'checking' || shiftAuthorityUi.kind === 'unavailable') return;
      void import('../services/etcStart/attachEtcHandoff')
        .then(async ({ reconcileEtcOnResume }) => {
          if (cancelled || !authorityGenRef.current.isCurrent(gen)) return;
          const { createEtcPort, productionEtcKv, shippedEtcIdentity } = await import('../services/etcStart/etcProduction');
          const { noteEtcActivityState, isEtcActivityVisible } = await import('../services/etcStart/etcActivityGate');
          // A retained storage ID is context, not proof the shift remains open.
          const currentSuiteShiftId = shiftAuthorityUi.kind === 'open' ? shiftAuthorityUi.periodId
            : shiftAuthorityUi.kind === 'legacy' && shiftActive ? await getCurrentShiftId() : null;
          noteEtcActivityState(AppState.currentState);
          if (cancelled || !authorityGenRef.current.isCurrent(gen)) return;
          const results = await reconcileEtcOnResume({
            currentSuiteShiftId,
            isCurrent: () => !cancelled && authorityGenRef.current.isCurrent(gen),
            companyId,
            driverId,
            nowMs: Date.now(),
            activityVisible: isEtcActivityVisible(),
            identity: shippedEtcIdentity(),
            kv: productionEtcKv(),
            port: createEtcPort(isEtcActivityVisible()),
          });
          if (cancelled || !authorityGenRef.current.isCurrent(gen) || currentSuiteShiftId && await getCurrentShiftId() !== currentSuiteShiftId) return;
          if (AppState.currentState === 'active') await retryEtcEnds(user, {
            confirmedCurrentStart: results.find(result => result.request?.suiteShiftId === currentSuiteShiftId && result.state === 'completed' && result.hos === 'started'),
            isCurrent: () => !cancelled && authorityGenRef.current.isCurrent(gen),
          });
        })
        .catch((err) => {
          console.warn('[AuthContext] ETC resume reconcile failed open:', err);
        });
    };
    reconcile();
    const sub = AppState.addEventListener('change', (state) => {
      void import('../services/etcStart/etcActivityGate').then(({ noteEtcActivityState }) => {
        noteEtcActivityState(state);
        if (state === 'active') reconcile();
      }).catch(() => {});
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [user?.driverId, user?.companyId, shiftActive, shiftAuthorityUi.kind, shiftAuthorityUi.kind === 'open' ? shiftAuthorityUi.periodId : null]);
  /**
   * The identity the last reconciliation was started for.
   *
   * NOT a boolean "already done" flag. AuthProvider sits above the router in
   * app/_layout.tsx and never unmounts: logout is setUser(null), so
   * driver A logging out and driver B logging in happens inside one
   * provider lifetime. A boolean would stay true and driver B would never
   * be reconciled at all. refreshSession (SSO deep link) can likewise
   * change the durable identity while mounted. Keying on the identity
   * makes the guard deduplicate repeats without ever suppressing a
   * genuine change — including a change back to "no identity".
   */
  const reconciledForRef = useRef<string | null>(null);

  /**
   * Start reconciliation for `local`, at most once per identity.
   *
   * Every transition first takes reconciliation ownership, so an in-flight
   * reconciliation for the previous driver can no longer publish state or
   * sign the new driver out.
   */
  const reconcileForIdentity = useCallback((local: { driverId: string; companyId: string | null } | null) => {
    const key = local ? `${local.driverId}|${local.companyId ?? ''}` : '<none>';
    if (reconciledForRef.current === key) return;
    reconciledForRef.current = key;
    void import('../services/authReconciliation')
      .then((m) => {
        m.invalidateReconciliation();
        return m.reconcileRestoredSession(local);
      })
      // Observed, not ignored: reconciliation failing must never surface
      // as an unhandled rejection, and must never block app entry.
      .catch((err) => {
        console.warn('[AuthContext] reconciliation failed:', err);
      });
  }, []);

  // Provider disposal invalidates all in-flight authority work.
  useEffect(() => {
    return () => {
      bumpAuthorityGeneration('provider_unmount');
      startShiftInFlightRef.current = false;
      abandonLatchRef.current.reset();
    };
  }, [bumpAuthorityGeneration]);

  // On mount: check SecureStore for existing session
  // OPTIMISTIC AUTH: If local session exists, trust it immediately and revalidate
  // in the background. This eliminates the 0-10 second splash screen hang on slow
  // networks. If background revalidation fails, user gets logged out then.
  useEffect(() => {
    if(!platformAccountReady)return;
    (async () => {
      try {
        const session = await getDriverSession();
        void import('../services/deviceAccount').then(m=>m.publishSuiteDeviceAccount()).catch(()=>{});

        // VC51.9I-RECOVERY5A: reconcile the persisted SDK Auth session
        // against the local identity that was (or was not) restored.
        //
        // Runs for BOTH cases on purpose. With no local session there can
        // still be a persisted SDK user — left by a previous install or an
        // abandoned driver switch — and that orphan must be signed out.
        // Null is passed explicitly rather than a fabricated identity.
        //
        // Deliberately NOT awaited: ordinary app entry is offline-capable
        // and must not become network-dependent. The result only decides
        // whether VERIFIED cloud operations may run; local entry proceeds
        // either way, and 'unavailable' (offline) is not a logout.
        reconcileForIdentity(
          session ? { driverId: session.driverId, companyId: session.companyId || null } : null,
        );

        if (session) {
          // Trust the local session immediately — no waiting for Firebase
          setUser(sessionToUser(session));
          setLoading(false);

          // Cold-start / session restore: force-refresh company config and
          // refresh durable enforcement LKG when a live read succeeds.
          // Independent of shift activity so cutover does not require
          // Start Shift. Does not clear auth/shift/JSA/DVIR state.
          if (session.companyId) {
            observeEnforcementSafety(session.companyId, 'AuthContext.sessionRestore').catch(() => {});
          }

          // Local flags are hints only. Under explicit_shift, cold start must
          // consult server resolveActiveDriverShift (never resume-login write).
          const shiftStarted = await SecureStore.getItemAsync('shiftStarted');
          const shiftEnded = await SecureStore.getItemAsync('shiftEnded');
          const priorLocalActive = shiftStarted === 'true' && shiftEnded !== 'true';
          setShiftActive(priorLocalActive);
          if (priorLocalActive) {
            const startTime = await SecureStore.getItemAsync('shiftStartTime');
            setShiftStartTime(startTime || null);
          }

          // Restore active package from shift start
          const savedPkgId = await SecureStore.getItemAsync('activePackageId');
          if (savedPkgId) setActivePackageId(savedPkgId);

          // Restore returning-to-yard state if app was killed mid-return.
          // Read through the serialized store so this cannot observe a torn
          // pair (a new attempt id with the previous departure time).
          const savedReturn = await returnStateStore.read();
          const savedReturnTime = savedReturn.ok ? savedReturn.value.departTimeIso : null;
          if (savedReturnTime && shiftEnded !== 'true') {
            setReturningToYard(true);
            setReturnDepartTime(savedReturnTime);
          }

          // Authoritative cold-start restoration (always when company known).
          void (async () => {
            const gen = authorityGenRef.current.current();
            try {
              const companyId = session.companyId || '';
              if (!companyId) {
                if (!authorityGenRef.current.isCurrent(gen)) return;
                setShiftAuthorityUi({ kind: 'legacy' });
                if (priorLocalActive) {
                  checkShiftOnResume(
                    session.driverId,
                    session.legalName || session.displayName,
                    session.companyId,
                  ).catch(() => {});
                }
                return;
              }
              const [
                { fetchCompanyConfig },
                { parseSuiteEnforcement },
                { isEnforcedExplicitShift },
                { postLoginEnforcedRestore },
              ] = await Promise.all([
                import('../services/companyConfig'),
                import('../services/workPeriodAuthority/suiteShiftAuthority'),
                import('../services/workPeriodAuthority/postLoginShiftRestoration'),
                import('../services/workPeriodAuthority/explicitShiftLifecycle'),
              ]);
              const cfg = await fetchCompanyConfig(companyId);
              const enforcement = parseSuiteEnforcement(cfg ?? undefined);
              const cached = await getCurrentShiftId();

              // Only enforced explicit_shift uses server authority on cold start.
              // Legacy/inert keeps priorLocalActive flags as before.
              if (!isEnforcedExplicitShift(enforcement)) {
                if (!authorityGenRef.current.isCurrent(gen)) return;
                setShiftAuthorityUi({ kind: 'legacy' });
                if (priorLocalActive) {
                  checkShiftOnResume(
                    session.driverId,
                    session.legalName || session.displayName,
                    session.companyId,
                    'wbs',
                    cached,
                    { enforcedExplicit: false },
                  ).catch(() => {});
                }
                return;
              }

              if (!authorityGenRef.current.isCurrent(gen)) return;
              setShiftAuthorityUi({ kind: 'checking' });
              const ui = await postLoginEnforcedRestore({
                enforcement,
                flags: {
                  setShiftActive,
                  setShiftStartTime,
                },
                gate: { isCurrent: () => authorityGenRef.current.isCurrent(gen) },
              });
              if (!authorityGenRef.current.isCurrent(gen)) {
                console.log('[AuthContext] Cold-start resolve stale — discarded');
                return;
              }
              if (!ui) return;
              setShiftAuthorityUi(ui);
              // Never checkShiftOnResume (no login write / auto-close) under enforcement.
              if (ui.kind === 'open') {
                if (!ui.offline) void prepareShiftJsa(ui.periodId);
                console.log('[AuthContext] Cold-start restored explicit shift via server resolve');
              } else if (ui.kind === 'none') {
                console.log('[AuthContext] Cold-start authority: no open shift (server_none)');
              } else {
                console.log(
                  '[AuthContext] Cold-start leave inactive (' +
                    (ui.kind === 'unavailable' ? ui.reason : 'leave') +
                    ')',
                );
              }
            } catch (err) {
              console.warn('[AuthContext] Cold-start shift restore failed closed:', err);
              // Fail closed: no mint. Stale generation → do not touch UI.
              if (!authorityGenRef.current.isCurrent(gen)) return;
              setShiftAuthorityUi({ kind: 'unavailable', reason: 'cold_start_error' });
              if (!priorLocalActive) {
                setShiftActive(false);
              }
            }
          })();

          // Revalidate in background (non-blocking). Secure path uses
          // verifyDriverSession; hard fail clears SDK+local without shift close.
          revalidateDriverSession().then(async (stillValid) => {
            if (!stillValid) {
              console.log('[AuthContext] Background revalidation failed — logging out');
              // Take reconciliation ownership so orphan SDK state cannot linger.
              bumpAuthorityGeneration('revalidation_hard_fail');
              startShiftInFlightRef.current = false;
              abandonLatchRef.current.reset();
              setStartShiftBusy(false);
              reconcileForIdentity(null);
              setUser(null);
              setShiftAuthorityUi({ kind: 'legacy' });
              setShiftActive(false);
              // revalidateDriverSession already performed secure sign-out + SecureStore clear
            } else {
              // Re-read session in case revalidation updated fields
              const freshSession = await getDriverSession();
              if (freshSession) {
                setUser(sessionToUser(freshSession));
              }
            }
          }).catch((err) => {
            // Unexpected throw only: soft keep (revalidate should not throw for hard fails)
            console.log('[AuthContext] Background revalidation error (keeping session):', err);
          });
          return; // Early return — loading already set to false above
        }
      } catch (err) {
        console.error('[AuthContext] Error checking session:', err);
      }
      // No session found (or error reading SecureStore) — done loading
      setLoading(false);
    })();
  }, [platformAccountReady]);

  const login = useCallback(async (displayName: string, passcode: string) => {
    const result = await verifyLogin(displayName, passcode);
    if (result.valid && result.driverId && result.displayName && result.passcodeHash) {
      // New identity — invalidate any in-flight resolve/claim from prior session.
      const loginGen = bumpAuthorityGeneration('login_identity');
      startShiftInFlightRef.current = false;
      abandonLatchRef.current.reset();
      setStartShiftBusy(false);

      await saveDriverSession(
        result.driverId,
        result.displayName,
        result.passcodeHash,
        result.isAdmin || false,
        result.isViewer || false,
        result.companyId,
        result.companyName,
        result.legalName,
        result.assignedRoutes,
        result.defaultPackageId
      );
      if(result.authVerified)void import('../services/deviceAccount').then(m=>m.publishSuiteDeviceAccount(true)).catch(()=>{});
      // Durable secure vs legacy marker — never inferred from passcodeHash alone later.
      {
        const { markSessionAuthMode, markSecureSessionVerified } = await import(
          '../services/secureSessionRevalidation'
        );
        if (result.authVerified) {
          await markSessionAuthMode('secure');
          // Login just established a verified SDK session — offline soft-fail eligible.
          await markSecureSessionVerified();
        } else {
          await markSessionAuthMode('legacy');
        }
      }
      // The identity changed: reconcile for the new driver. The login
      // itself already established and verified the SDK session, but this
      // keeps reconciliation state owned by the current identity rather
      // than whatever the previous driver left behind.
      reconcileForIdentity({
        driverId: result.driverId,
        companyId: result.companyId || null,
      });

      // Pre-load profile + vehicle info from Firebase (fire-and-forget)
      // So truck/trailer/signature are ready for SSO deep links + shift start
      loadDriverProfile(result.passcodeHash).catch(() => {});
      loadVehicleInfo(result.passcodeHash).catch(() => {});

      // Cutover / enforcement LKG: force-refresh company config on secure
      // login and persist durable enforcement safety state when the live
      // read succeeds. Does not clear auth, shift, JSA, or DVIR keys.
      if (result.companyId) {
        observeEnforcementSafety(result.companyId, 'AuthContext.login').catch(() => {});
      }

      // SSO app-switcher tracking is always reset on fresh identity login.
      await clearSSOLaunchedApps();
      // Serialized with every other return-state writer, so an in-flight
      // abandonment from the previous identity cannot interleave with this reset.
      const returnReset = await returnStateStore.clearAll();
      if (!returnReset.ok) {
        console.warn('[AuthContext] login could not reset return state:', returnReset.reason);
      }
      setReturningToYard(false);
      setReturnDepartTime(null);

      // ── Explicit-shift restoration via server resolve (never mint on login) ──
      try {
        const companyId = result.companyId || '';
        const [{ fetchCompanyConfig }, { parseSuiteEnforcement, mayUseDateFallback }, { isEnforcedExplicitShift }, { postLoginEnforcedRestore }] =
          await Promise.all([
            import('../services/companyConfig'),
            import('../services/workPeriodAuthority/suiteShiftAuthority'),
            import('../services/workPeriodAuthority/postLoginShiftRestoration'),
            import('../services/workPeriodAuthority/explicitShiftLifecycle'),
          ]);
        const cfg = companyId ? await fetchCompanyConfig(companyId) : null;
        const enforcement = parseSuiteEnforcement(cfg ?? undefined);

        if (isEnforcedExplicitShift(enforcement)) {
          if (!result.authVerified) {
            // Legacy dual-run login cannot call shift authority callables.
            if (!authorityGenRef.current.isCurrent(loginGen)) return { success: true };
            setShiftAuthorityUi({ kind: 'unavailable', reason: 'driver_session_required' });
            await SecureStore.deleteItemAsync('shiftStarted');
            setShiftActive(false);
            setShiftStartTime(null);
            console.log(
              '[AuthContext] Post-login shift blocked — secure SDK session required for explicit_shift',
            );
          } else {
            if (!authorityGenRef.current.isCurrent(loginGen)) return { success: true };
            setShiftAuthorityUi({ kind: 'checking' });
            const ui = await postLoginEnforcedRestore({
              enforcement,
              flags: { setShiftActive, setShiftStartTime },
              gate: { isCurrent: () => authorityGenRef.current.isCurrent(loginGen) },
            });
            if (!authorityGenRef.current.isCurrent(loginGen) || !ui) {
              console.log('[AuthContext] Post-login resolve stale — discarded');
            } else {
              setShiftAuthorityUi(ui);
              if (ui.kind === 'open') {
                if (!ui.offline) void prepareShiftJsa(ui.periodId);
                const savedPkgId = await SecureStore.getItemAsync('activePackageId');
                if (savedPkgId && authorityGenRef.current.isCurrent(loginGen)) {
                  setActivePackageId(savedPkgId);
                }
                console.log('[AuthContext] Restored explicit shift after login via server resolve');
              } else if (ui.kind === 'none') {
                setActivePackageId(null);
                await SecureStore.deleteItemAsync('activePackageId');
                console.log('[AuthContext] Post-login authority: no open shift (server_none)');
              } else {
                console.log(
                  '[AuthContext] Post-login shift restore blocked (' +
                    (ui.kind === 'unavailable' ? ui.reason : 'blocked') +
                    ') — Start Shift disabled until authority clears',
                );
              }
            }
          }
        } else if (mayUseDateFallback(enforcement)) {
          if (!authorityGenRef.current.isCurrent(loginGen)) return { success: true };
          // Legacy/inert: established clean-slate on fresh login.
          setShiftAuthorityUi({ kind: 'legacy' });
          await SecureStore.deleteItemAsync('shiftEnded');
          await SecureStore.deleteItemAsync('shiftStarted');
          await SecureStore.deleteItemAsync('activePackageId');
          await clearCurrentShiftId();
          setShiftActive(false);
          setShiftStartTime(null);
          setActivePackageId(null);
        } else {
          if (!authorityGenRef.current.isCurrent(loginGen)) return { success: true };
          // invalid / unknown contract — fail closed (no mint from local flags)
          setShiftAuthorityUi({ kind: 'unavailable', reason: 'enforcement_invalid' });
          await SecureStore.deleteItemAsync('shiftStarted');
          setShiftActive(false);
          setShiftStartTime(null);
        }
      } catch (err) {
        console.warn('[AuthContext] Post-login shift restore failed closed:', err);
        if (authorityGenRef.current.isCurrent(loginGen)) {
          setShiftAuthorityUi({ kind: 'unavailable', reason: 'post_login_error' });
          await SecureStore.deleteItemAsync('shiftStarted');
          setShiftActive(false);
          setShiftStartTime(null);
        }
      }

      setUser({
        driverId: result.driverId,
        displayName: result.displayName,
        legalName: result.legalName,
        passcodeHash: result.passcodeHash,
        isAdmin: result.isAdmin || false,
        isViewer: result.isViewer || false,
        role: result.isAdmin ? 'admin' : result.isViewer ? 'viewer' : 'driver',
        companyId: result.companyId,
        companyName: result.companyName,
        assignedRoutes: result.assignedRoutes,
        defaultPackageId: result.defaultPackageId,
      });
      return { success: true };
    }
    return { success: false, error: result.error || 'Invalid name or passcode' };
  }, [bumpAuthorityGeneration]);

  const startShift = useCallback(async (packageId?: string, mileage?: SuiteOdometerReading): Promise<StartShiftResult> => {
    if (!user) return { ok: false, reason: 'no_user' };
    if (user.role === 'viewer') return { ok: false, reason: 'viewer_account' };
    // Single-flight: first confirm owns the operation; later taps no-op.
    if (startShiftInFlightRef.current) {
      return { ok: false, reason: 'in_flight' };
    }
    startShiftInFlightRef.current = true;
    setStartShiftBusy(true);
    const gen = authorityGenRef.current.current();
    // Capture timestamp FIRST — before any awaits steal seconds
    const startTime = new Date().toISOString();
    const _now = new Date();
    const localDate = `${_now.getFullYear()}-${String(_now.getMonth() + 1).padStart(2, '0')}-${String(_now.getDate()).padStart(2, '0')}`;
    const pkg = packageId || user.defaultPackageId || null;

    try {
      if (!authorityGenRef.current.isCurrent(gen)) {
        return { ok: false, reason: 'stale_generation' };
      }
      const [{ fetchCompanyConfig }, { parseSuiteEnforcement }, { isEnforcedExplicitShift }, { claimEnforcedExplicitStart }] =
        await Promise.all([
          import('../services/companyConfig'),
          import('../services/workPeriodAuthority/suiteShiftAuthority'),
          import('../services/workPeriodAuthority/postLoginShiftRestoration'),
          import('../services/workPeriodAuthority/explicitShiftLifecycle'),
        ]);
      const cfg = user.companyId ? await fetchCompanyConfig(user.companyId) : null;
      const enforcement = parseSuiteEnforcement(cfg ?? undefined);

      // ── Enforced explicit_shift: server claim only (no client login REST) ──
      if (isEnforcedExplicitShift(enforcement)) {
        if (shiftAuthorityUi.kind !== 'none' && shiftAuthorityUi.kind !== 'checking') {
          // Still allow claim attempt if UI is stale none-check; resolve re-runs inside claim.
          if (shiftAuthorityUi.kind === 'open' || shiftAuthorityUi.kind === 'unavailable') {
            console.log('[startShift] refused — authority UI kind=' + shiftAuthorityUi.kind);
            return { ok: false, reason: shiftAuthorityUi.kind === 'unavailable' ? shiftAuthorityUi.reason : 'open_explicit_shift_exists' };
          }
        }
        const claim = await claimEnforcedExplicitStart({
          flags: { setShiftActive, setShiftStartTime },
          packageId: pkg,
          startTimeIso: startTime,
          gate: { isCurrent: () => authorityGenRef.current.isCurrent(gen) },
        });
        if (!authorityGenRef.current.isCurrent(gen)) {
          return { ok: false, reason: 'stale_generation' };
        }
        if (!claim.ok) {
          if (claim.openPeriodId) {
            setShiftAuthorityUi({
              kind: 'open',
              periodId: claim.openPeriodId,
              originLocalDate: claim.openPeriodId.slice(0, 10),
            });
          } else {
            setShiftAuthorityUi({ kind: 'unavailable', reason: claim.reason });
          }
          console.log('[startShift] refused claim — ' + claim.reason);
          return { ok: false, reason: claim.reason };
        }
        setShiftAuthorityUi({
          kind: 'open',
          periodId: claim.periodId,
          originLocalDate: claim.originLocalDate,
        });
        import('../services/dvirGate')
          .then(({ createSuiteDvirGate }) =>
            createSuiteDvirGate({ isShiftActive: () => true }).clearDvirRoutingAfterFinalization(),
          )
          .catch(() => {});
        if (user.companyId) {
          sendShiftStartToChat(user.driverId, user.legalName || user.displayName, user.companyId).catch(() => {});
        }
        if (pkg) {
          await SecureStore.setItemAsync('activePackageId', pkg);
          if (authorityGenRef.current.isCurrent(gen)) setActivePackageId(pkg);
        }
        if (!authorityGenRef.current.isCurrent(gen)) {
          return { ok: false, reason: 'stale_generation' };
        }
        wbDiagLog({
          area: 'shift',
          event: 'shiftId.claimed',
          source: 'AuthContext.startShift',
          result: 'ok',
          reason: claim.claimed ? 'server claim' : 'adopted existing binding',
          shiftId: claim.periodId,
          extra: {
            startTime,
            originLocalDate: claim.originLocalDate,
            claimed: claim.claimed,
            packageId: pkg,
          },
        });
        console.log('[AuthContext] Shift claimed for:', user.displayName, 'package:', pkg || 'none');
        void prepareShiftJsa(claim.periodId);
        // Every ETC import stays inside this boundary. A module-load failure
        // must not reach the outer startShift catch after the server accepted.
        const acceptedBinding = {
          periodId: claim.periodId,
          originLocalDate: claim.originLocalDate,
        };
        let settled: { ok: true; etc: StartShiftEtcOutcome } | { ok: false; reason: string };
        try {
          const { settleEnforcedShiftClaim } = await import('../services/etcStart/enforcedStartBoundary');
          const { shippedEtcIdentity } = await import('../services/etcStart/etcProduction');
          const result = await settleEnforcedShiftClaim({
            claim,
            binding: acceptedBinding,
            isCurrent: () => authorityGenRef.current.isCurrent(gen),
            companyId: user.companyId ?? null,
            driverId: user.driverId,
            activityVisible: AppState.currentState === 'active',
            identity: shippedEtcIdentity(),
            mileage,
          });
          if (!result.ok) settled = { ok: false, reason: result.reason };
          else settled = { ok: true, etc: result.etc };
        } catch (etcErr) {
          console.warn('[startShift] ETC module did not change the Suite shift:', etcErr);
          if (!authorityGenRef.current.isCurrent(gen)) {
            settled = { ok: false, reason: 'stale_generation' };
          } else {
            settled = {
              ok: true,
              etc: {
                hos: 'unknown',
                gps: 'unknown',
                driverText: 'ETC hours of service: not confirmed.',
                blocksShift: false,
              },
            };
          }
        }
        if (!settled.ok) return settled;
        return { ok: true, etc: settled.etc };
      }

      // Legacy / inert does not emit an ETC start. A local mint can still
      // return ok:true after a binding-write failure, so this branch stays
      // out of the handoff.

      // ── Legacy / inert: local mint + direct REST login (unchanged) ──
      const [{ decidePreMintShiftGate }, { fetchShiftDayDoc }] = await Promise.all([
        import('../services/workPeriodAuthority/postLoginShiftRestoration'),
        import('../services/shiftTracking'),
      ]);
      const cached = await getCurrentShiftId();
      const gate = await decidePreMintShiftGate({
        enforcement,
        cachedShiftId: cached,
        localDate,
        nowMs: Date.now(),
        companyId: user.companyId || '',
        driverId: user.driverId,
        fetchDayDoc: (date) => fetchShiftDayDoc(user.driverId, date),
      });
      if (!gate.allowMint) {
        if (gate.openPeriodId) {
          await setCurrentShiftId(gate.openPeriodId);
          await SecureStore.setItemAsync('shiftStarted', 'true');
          await SecureStore.deleteItemAsync('shiftEnded');
          setShiftActive(true);
          console.log('[startShift] refused mint — open restored periodId=' + gate.openPeriodId);
        } else {
          console.log('[startShift] refused mint — ' + gate.reason);
        }
        return { ok: false, reason: gate.reason };
      }
      if (cached) await clearCurrentShiftId();

      const shiftId = mintShiftId();
      let asyncStorageWriteOk = false;
      try {
        await setCurrentShiftBinding(shiftId, shiftId.slice(0, 10));
        asyncStorageWriteOk = true;
      } catch (err) {
        console.warn('[startShift] setCurrentShiftBinding failed:', err);
      }
      import('../services/dvirGate')
        .then(({ createSuiteDvirGate }) =>
          createSuiteDvirGate({ isShiftActive: () => true }).clearDvirRoutingAfterFinalization(),
        )
        .catch(() => {});
      wbDiagLog({
        area: 'shift',
        event: 'shiftId.minted',
        source: 'AuthContext.startShift',
        result: 'ok',
        reason: 'legacy path local mint',
        shiftId,
        extra: { startTime, localDate, asyncStorageWriteOk, packageId: pkg },
      });
      setShiftActive(true);
      setShiftStartTime(startTime);
      setShiftAuthorityUi({ kind: 'legacy' });
      recordShiftEvent(
        'login',
        user.driverId,
        user.legalName || user.displayName,
        user.companyId,
        'wbs',
        shiftId,
        { enforcedExplicit: false, allowDirectWrite: true },
      ).catch((err) => console.warn('[startShift] recordShiftEvent failed:', err));
      if (user.companyId) {
        sendShiftStartToChat(user.driverId, user.legalName || user.displayName, user.companyId).catch(() => {});
      }
      await SecureStore.setItemAsync('shiftStarted', 'true');
      await SecureStore.setItemAsync('shiftStartTime', startTime);
      await SecureStore.deleteItemAsync('shiftEnded');
      if (pkg) {
        await SecureStore.setItemAsync('activePackageId', pkg);
        setActivePackageId(pkg);
      }
      if (!authorityGenRef.current.isCurrent(gen)) {
        return { ok: false, reason: 'stale_generation' };
      }
      void prepareShiftJsa(shiftId);
      console.log('[AuthContext] Shift started (legacy) for:', user.displayName);
      return { ok: true };
    } catch (err) {
      console.warn('[startShift] failed closed:', err);
      return { ok: false, reason: 'start_shift_error' };
    } finally {
      // Release single-flight only if this attempt still owns the slot and
      // generation is current (logout bumps gen and clears busy separately).
      if (authorityGenRef.current.isCurrent(gen)) {
        startShiftInFlightRef.current = false;
        setStartShiftBusy(false);
      } else {
        startShiftInFlightRef.current = false;
      }
    }
  }, [user, shiftAuthorityUi]);

  // In-flight guards (6/11/2026) — block a double-tap from appending a duplicate
  // depart_return / logout while the first invocation is still resolving. The
  // record-layer transition guard is the ultimate safety net; these stop the bad
  // UI action from even firing.
  const returnInFlight = useRef(false);
  const arrivalInFlight = useRef(false);

  const startReturn = useCallback(async (): Promise<import('../services/returnStart').ReturnStartResult> => {
    if (!user) return { ok: false, reason: 'no_user' };
    // Caller gate: Return-to-Yard is only valid during an OPEN shift, and not if
    // already returning — prevents a stray/duplicate depart_return.
    if (!shiftActive) return { ok: false, reason: 'no_open_shift' };
    if (returnInFlight.current) return { ok: false, reason: 'in_flight' };
    returnInFlight.current = true;
    const gen = authorityGenRef.current.current();
    try {
      const [{ createSuiteDvirGate }, { checkPreTripTransition }] = await Promise.all([
        import('../services/dvirGate'), import('../services/dvirGate/preTripTransition'),
      ]);
      const preTrip = await checkPreTripTransition(createSuiteDvirGate({ isShiftActive: () => shiftActive }));
      if (!preTrip.allowed) return { ok: false, reason: preTrip.reason };
      if (!authorityGenRef.current.isCurrent(gen)) return { ok: false, reason: 'stale_generation' };
      if (returningToYard) return { ok: true };
      const now = new Date().toISOString();
      const [{ fetchCompanyConfig }, { parseSuiteEnforcement }, { isEnforcedExplicitShift }, { recordEnforcedDepartReturn }] =
        await Promise.all([
          import('../services/companyConfig'),
          import('../services/workPeriodAuthority/suiteShiftAuthority'),
          import('../services/workPeriodAuthority/postLoginShiftRestoration'),
          import('../services/workPeriodAuthority/explicitShiftLifecycle'),
        ]);
      const cfg = user.companyId ? await fetchCompanyConfig(user.companyId) : null;
      const enforcement = parseSuiteEnforcement(cfg ?? undefined);

      // Stable identity for THIS return attempt. Reuse a persisted id if a prior
      // start failed mid-flight (idempotent retry of the same attempt); mint a
      // fresh one otherwise, so a SECOND return in the same shift is a distinct
      // attempt. Persist before the server call so a retry reuses it.
      const periodForAttempt = (await getCurrentShiftId()) || 'wbs';
      // Read-or-mint-and-persist is a read-modify-write on shared state, so it
      // runs inside the store's critical section: two concurrent starts cannot
      // mint two identities for one return, and a storage failure is reported
      // rather than leaving the attempt unpersisted.
      const reserved = await returnStateStore.reserveAttempt(() => mintReturnAttemptId(periodForAttempt));
      if (!reserved.ok) {
        console.warn('[AuthContext] could not persist a return attempt id:', reserved.reason);
        return { ok: false, reason: reserved.reason || 'return_failed' };
      }
      const attemptId = reserved.value.attemptId;

      if (isEnforcedExplicitShift(enforcement)) {
        const periodId = await getCurrentShiftId();
        const result = await recordEnforcedDepartReturn({ periodId, attemptId });
        if (!result.ok) {
          console.warn('[AuthContext] recordDepartReturn failed — not entering return state:', result.reason);
          return { ok: false, reason: result.reason || 'return_failed' };
        }
      } else {
        const recorded = await recordShiftEvent(
          'depart_return',
          user.driverId,
          user.legalName || user.displayName,
          user.companyId,
          'wbs',
          undefined,
          { enforcedExplicit: false, allowDirectWrite: true },
        );
        if (!recorded) return { ok: false, reason: 'return_failed' };
      }
      if (!authorityGenRef.current.isCurrent(gen)) return { ok: false, reason: 'stale_generation' };
      // Stamp the departure time only while THIS attempt still owns the state,
      // so a slow start cannot overwrite a newer attempt's departure time.
      const departed = await returnStateStore.markDeparted(attemptId, now);
      if (!departed.ok) {
        console.warn('[AuthContext] could not persist the return departure time:', departed.reason);
        return { ok: false, reason: departed.reason || 'return_failed' };
      }
      if (departed.value === 'not_owner') return { ok: false, reason: 'identity_superseded' };
      if (!authorityGenRef.current.isCurrent(gen)) return { ok: false, reason: 'stale_generation' };
      setReturningToYard(true);
      setReturnDepartTime(now);
      console.log('[AuthContext] Return to yard started for:', user.displayName);
      return { ok: true };
    } catch (err) {
      console.warn('[AuthContext] Return to yard failed:', err);
      return { ok: false, reason: 'return_failed' };
    } finally {
      returnInFlight.current = false;
    }
  }, [user, shiftActive, returningToYard]);

  // Divert from the return-to-yard drive when a new job is accepted. This is
  // NOT an arrival and NOT a shift close: recordEnforcedDepartReturn only
  // appended a depart_return event (the server period stays OPEN), so exiting
  // the returning state needs no server revert. The depart_return event remains
  // in the shift history, preserving the return attempt; daySummary only counts
  // a returning leg when a depart_return is immediately followed by a logout,
  // so a diverted (superseded) depart_return is never counted as yard time.
  const abandonReturn = useCallback(async (): Promise<import('../services/returnStart').ReturnStartResult> => {
    if (!user) return { ok: false, reason: 'no_user' };
    // Nothing to abandon — treat as already-diverted rather than a failure.
    if (!shouldDivertFromReturn({ hasUser: !!user, returningToYard })) return { ok: true };
    // Durable cancellation marker linked to the return attempt: append a
    // return_abandoned event so history shows the return was diverted (the
    // depart_return stays; this records it was abandoned, NOT that the driver
    // arrived). The shift stays OPEN (the server's open period is untouched;
    // isOpenShiftLastEvent counts return_abandoned as an open-shift event).
    //
    // Under an ENFORCED explicit shift, driver_shifts direct writes are
    // governed server-side and a client write would be DENIED, so we route
    // through the governed callable (recordEnforcedReturnAbandoned). If that
    // fails we do NOT clear the local returning state — mirroring depart-return,
    // the app must not show a divert the server never recorded, so the yard card
    // stays and the driver (or another device) still resolves the authoritative
    // "returning" state. On a non-enforced shift the direct write is permitted.
    //
    // The race discipline (single-owner latch, generation re-check before every
    // durable write, compare-and-delete of the persisted attempt id) lives in
    // runReturnAbandon so it is executable in node:test; everything below is the
    // port wiring. Capture the generation BEFORE the first await: an abandonment
    // that resolves after a logout / account switch must neither delete a NEWER
    // session's persisted return identity nor clear its yard card.
    const gen = authorityGenRef.current.current();
    const isCurrent = () => authorityGenRef.current.isCurrent(gen);
    const [{ fetchCompanyConfig }, { parseSuiteEnforcement }, { isEnforcedExplicitShift }, { recordEnforcedReturnAbandoned }] =
      await Promise.all([
        import('../services/companyConfig'),
        import('../services/workPeriodAuthority/suiteShiftAuthority'),
        import('../services/workPeriodAuthority/postLoginShiftRestoration'),
        import('../services/workPeriodAuthority/explicitShiftLifecycle'),
      ]);
    if (!isCurrent()) return { ok: false, reason: 'stale_generation' };
    const cfg = user.companyId ? await fetchCompanyConfig(user.companyId) : null;
    if (!isCurrent()) return { ok: false, reason: 'stale_generation' };
    const enforcement = parseSuiteEnforcement(cfg ?? undefined);
    const driverId = user.driverId;
    const driverName = user.legalName || user.displayName;
    const companyId = user.companyId;

    const outcome = await runReturnAbandon({
      enforced: isEnforcedExplicitShift(enforcement),
      isCurrent,
      latch: abandonLatchRef.current,
      // The abandonment must carry the SAME attempt id the return started with,
      // so it links to that exact attempt and dedupes per attempt (a second
      // return in this shift gets its own abandonment). SecureStore is the
      // source of truth, so this is correct after an app restart too.
      readAttemptId: async () => {
        const snapshot = await returnStateStore.read();
        return snapshot.ok ? snapshot.value.attemptId : null;
      },
      readPeriodId: () => getCurrentShiftId(),
      recordAbandoned: ({ periodId, attemptId }) => recordEnforcedReturnAbandoned({ periodId, attemptId }),
      recordLegacyAbandoned: () => {
        void recordShiftEvent(
          'return_abandoned',
          driverId,
          driverName,
          companyId,
          'wbs',
          undefined,
          { enforcedExplicit: false, allowDirectWrite: true },
        ).catch(() => {});
      },
      // Ownership decision and BOTH deletes in one serialized critical section:
      // SecureStore has no compare-and-swap, so a read-then-delete written here
      // as separate awaits would still destroy a newer attempt persisted in the
      // gap. Storage failure is surfaced, never swallowed.
      clearOwnedReturnState: (expected) => returnStateStore.clearIfOwner(expected),
      clearAllReturnState: () => returnStateStore.clearAll(),
      clearReturnUi: () => {
        setReturningToYard(false);
        setReturnDepartTime(null);
      },
      isValidAttemptId: isReturnAttemptId,
      log: (event, detail) => {
        console.log(JSON.stringify({ tag: '[shiftAuthority]', event, ...(detail ?? {}) }));
      },
    });

    if (!outcome.ok) {
      // Keeping return state is the point: never show a divert the server did
      // not record, and keep the attempt id so a retry is the SAME attempt.
      // The reason is RETURNED so the card can tell the driver, instead of the
      // tap looking like it did nothing.
      console.warn('[AuthContext] return divert not applied — keeping return state:', outcome.reason);
      void import('../services/wbDiagLog')
        .then(({ wbDiagLog }) => wbDiagLog({
          area: 'shift',
          event: 'returnDivert.refused',
          source: 'AuthContext.abandonReturn',
          result: 'error',
          reason: outcome.reason,
        }))
        .catch(() => {});
      return { ok: false, reason: outcome.reason };
    }
    console.log('[AuthContext] Return-to-yard diverted to new work for:', user.displayName);
    return { ok: true };
  }, [user, returningToYard]);

  const confirmArrival = useCallback(async (odometerMiles?: number, reading?: SuiteOdometerReading): Promise<boolean> => {
    if (!user) return false;
    // Caller gate: arrival ends an OPEN shift (active, or returning-to-yard). If
    // there's no open shift there is nothing to close — skip the logout write
    // (the record-layer guard would skip it anyway) and let navigation proceed.
    // This blocks the spurious second confirmArrival that produced the
    // "...logout -> depart_return -> logout" tail.
    if (!shiftActive && !returningToYard) return false;
    if (arrivalInFlight.current) return false;
    arrivalInFlight.current = true;
    try {
    const [{ fetchCompanyConfig }, { parseSuiteEnforcement }, { isEnforcedExplicitShift }, { closeEnforcedExplicit }] =
      await Promise.all([
        import('../services/companyConfig'),
        import('../services/workPeriodAuthority/suiteShiftAuthority'),
        import('../services/workPeriodAuthority/postLoginShiftRestoration'),
        import('../services/workPeriodAuthority/explicitShiftLifecycle'),
      ]);
    const cfg = user.companyId ? await fetchCompanyConfig(user.companyId) : null;
    const enforcement = parseSuiteEnforcement(cfg ?? undefined);
    const periodId = await getCurrentShiftId();

    const { readArrivalRecord } = await import('../services/dvirGate/arrivalFlow');
    const arrival = await readArrivalRecord(AsyncStorage);
    const endMode = arrival?.shiftId === periodId && arrival.endMode === 'already_at_yard' ? arrival.endMode : undefined;
    let shiftEndOk = false;
    if (isEnforcedExplicitShift(enforcement)) {
      // Server close: periodId + optional total miles (0..5000). No client logout/REST.
      // Present-but-invalid miles must NOT silently omit and close.
      const odo = classifyCloseOdometerMiles(odometerMiles);
      if (odo.kind === 'invalid') {
        console.warn('[confirmArrival] invalid odometer miles — close blocked:', odo.reason);
        return false;
      }
      const closed = await closeEnforcedExplicit({
        periodId,
        odometerMiles: odo.kind === 'valid' ? odo.miles : undefined,
        endMode,
        gate: { isCurrent: () => true },
      });
      shiftEndOk = closed.ok;
      if (!shiftEndOk) {
        if (closed.reason?.includes('unfinished_ticket_jobs')) {
          Alert.alert('Finish your WB T job first',
            'You still have an unfinished job in WB T. Return to WB T and finish the delivery or resolve the load before ending your shift. Queued jobs can stay in the Job Drawer.');
        }
        console.warn(
          '[confirmArrival] closeDriverShift failed — retaining active local state:',
          closed.reason,
        );
        // Do not clear local active flags on failed close.
        return false;
      }
    } else {
      shiftEndOk = await recordShiftEvent(
        'logout',
        user.driverId,
        user.legalName || user.displayName,
        user.companyId,
        'wbs',
        periodId || undefined,
        { enforcedExplicit: false, allowDirectWrite: true, endMode },
      ).catch(() => false);
      if (!shiftEndOk) {
        console.warn('[confirmArrival] logout shift event did not persist after retry — shift may show open until next-login auto-close');
      }
      // Legacy: odometer via REST on day doc
      if (odometerMiles != null && odometerMiles > 0) {
        import('../services/shiftTracking').then(({ writeOdometerMiles }) =>
          writeOdometerMiles(user.driverId, odometerMiles, { enforcedExplicit: false }).catch(() => {}));
      }
    }
    if (shiftEndOk) await preparedShiftJsa.endShift(periodId).catch(()=>{});
    if (shiftEndOk) await endEtcForSuiteShift(user, periodId, reading).catch(error => console.warn('[ETC] End remains pending:', String(error)));
    // NOTE: shiftId is intentionally NOT cleared here. Day Summary needs
    // it to scope the JSA query (jsa_day_status WHERE shiftId == X).
    // Real cleanup happens on full logout (logoutWithCascade / logout below).
    Location.getLastKnownPositionAsync().then(loc => {
      if (loc) saveYardLocation(loc.coords.latitude, loc.coords.longitude).catch(() => {});
    }).catch(() => {});
    // Update local state + SecureStore only after successful close (enforced) or best-effort (legacy)
    setShiftActive(false);
    setReturningToYard(false);
    setReturnDepartTime(null);
    setShiftAuthorityUi(isEnforcedExplicitShift(enforcement) ? { kind: 'none' } : { kind: 'legacy' });
    try {
      const { createSuiteDvirGate } = await import('../services/dvirGate');
      const { getCurrentShiftId: getSid } = await import('../services/shiftTracking');
      const gate = createSuiteDvirGate({
        isShiftActive: () => false,
        });
      await gate.clearDvirRoutingAfterFinalization();
      const sid = await getSid();
      if (sid) await gate.finalizeShiftDvirSummary(sid);
    } catch {
      /* non-blocking for navigation — hydrate path can still upgrade from receipts */
    }
    Promise.all([
      SecureStore.setItemAsync('shiftEnded', 'true'),
      SecureStore.deleteItemAsync('shiftStarted'),
      // Return state goes through the shared store so this cannot interleave
      // with an abandonment or a start that is still resolving. The store
      // reports failure instead of rejecting, so surface it rather than letting
      // the surrounding catch swallow nothing. Arrival still proceeds: the
      // 'shiftEnded' flag written here is what suppresses a stale return on
      // restore, so a failed clear cannot resurrect the yard card.
      returnStateStore.clearAll().then((r) => {
        if (!r.ok) console.warn('[AuthContext] arrival could not clear return state:', r.reason);
      }),
    ]).catch(() => {});
    console.log('[AuthContext] Arrived at yard, shift ended for:', user.displayName);
    // No cascade here — day summary screen handles logout via logoutWithCascade
    return true;
    } finally {
      arrivalInFlight.current = false;
    }
  }, [user, shiftActive, returningToYard]);

  const logoutWithCascade = useCallback(async () => {
    // Invalidate in-flight resolve/claim so they cannot restore after logout.
    bumpAuthorityGeneration('logout_cascade');
    startShiftInFlightRef.current = false;
    abandonLatchRef.current.reset();
    setStartShiftBusy(false);
    setShiftAuthorityUi({ kind: 'legacy' });
    // Post-Trip gate: never complete logout while the active shift lacks
    // a durable Post-Trip receipt. Launch eQuipment and abort cleanup.
    // vc51.9C: NO null-shiftId escape hatch — the gate fails closed on a
    // missing id; the caller never pre-filters it away.
    if (shiftActive && user) {
      try {
        const { createSuiteDvirGate } = await import('../services/dvirGate');
        const gate = createSuiteDvirGate({ isShiftActive: () => true });
        const post = await gate.ensurePostTripGate({ alertOnBlock: true });
        if (!post.allowed) {
          console.log('[logoutWithCascade] blocked — Post-Trip required before logout');
          return;
        }
      } catch (err) {
        console.warn('[logoutWithCascade] Post-Trip gate error (blocking logout):', err);
        return;
      }
    }
    // Safety net: normally End Shift (confirmArrival) already closed the shift.
    // If still active, close via server callable under enforcement (no dual REST).
    if (shiftActive && user) {
      try {
        const [{ fetchCompanyConfig }, { parseSuiteEnforcement }, { isEnforcedExplicitShift }, { closeEnforcedExplicit }] =
          await Promise.all([
            import('../services/companyConfig'),
            import('../services/workPeriodAuthority/suiteShiftAuthority'),
            import('../services/workPeriodAuthority/postLoginShiftRestoration'),
            import('../services/workPeriodAuthority/explicitShiftLifecycle'),
          ]);
        const cfg = user.companyId ? await fetchCompanyConfig(user.companyId) : null;
        const enforcement = parseSuiteEnforcement(cfg ?? undefined);
        if (isEnforcedExplicitShift(enforcement)) {
          const periodId = await getCurrentShiftId();
          const closed = await closeEnforcedExplicit({ periodId });
          if (closed.ok) await preparedShiftJsa.endShift(periodId).catch(()=>{});
          if (closed.ok) await endEtcForSuiteShift(user, periodId).catch(error => console.warn('[ETC] End remains pending:', String(error)));
          if (!closed.ok) {
            console.warn('[logoutWithCascade] closeDriverShift failed:', closed.reason);
          }
        } else {
          const shiftEndOk = await recordShiftEvent(
            'logout',
            user.driverId,
            user.legalName || user.displayName,
            user.companyId,
            'wbs',
            undefined,
            { enforcedExplicit: false, allowDirectWrite: true },
          ).catch(() => false);
          if (shiftEndOk) await preparedShiftJsa.endShift(await getCurrentShiftId()).catch(()=>{});
          if (shiftEndOk) await endEtcForSuiteShift(user, await getCurrentShiftId()).catch(error => console.warn('[ETC] End remains pending:', String(error)));
          if (!shiftEndOk) {
            console.warn('[logoutWithCascade] logout shift event did not persist after retry');
          }
        }
      } catch (err) {
        console.warn('[logoutWithCascade] shift close safety net error:', err);
      }
    }
    if (user) {
      // Write RTDB signal — apps for the same driverHash self-logout on
      // next foreground (manual + SSO both honor it as of 4/27/2026).
      // Deep-link cascade was retired here on 5/2/2026: launching WB T
      // during logout pollutes Android's task stack and the prior SSO
      // ${scheme}://login intent gets re-delivered, routing WB T to its
      // SSOLogin screen which silently re-authenticates the driver.
      // Field-confirmed regression. Each target app self-detects logoutAt
      // on cold start + warm resume — no foreground-launch needed.
      await writeLogoutSignal(user.passcodeHash);
    }
    await SecureStore.deleteItemAsync('shiftStarted');
    await SecureStore.deleteItemAsync('shiftEnded');
    const returnCleared = await returnStateStore.clearAll();
    if (!returnCleared.ok) {
      console.warn('[AuthContext] logout could not clear return state:', returnCleared.reason);
    }
    await SecureStore.deleteItemAsync('activePackageId');
    clearCurrentShiftId().catch(() => {});
    // Match logout()'s cleanup: wipe per-shift / per-session AsyncStorage.
    await AsyncStorage.multiRemove([...LOGOUT_ASYNCSTORAGE_KEYS]).catch(() => {});
    wbDiagLog({
      area: 'logout',
      event: 'currentShiftId.cleared',
      source: 'AuthContext.logoutWithCascade',
      result: 'ok',
      reason: 'logoutWithCascade — full cascade end-of-day path',
      driverHash: user?.passcodeHash,
      extra: { trigger: 'logoutWithCascade' },
    });
    setShiftActive(false);
    setReturningToYard(false);
    setReturnDepartTime(null);
    setActivePackageId(null);
    // End the verified Auth session BEFORE local teardown, so a driver is
    // never left signed in to Firebase with local state already cleared.
    // secureSignOut swallows an unowned/absent session and still removes the
    // legacy token material, so logout completes even if sign-out fails.
    {
      // Cancel any in-flight login FIRST, so a sign-in still resolving
      // cannot land after teardown and resurrect the identity we are
      // logging out. Then end the verified session before local cleanup.
      const secure = await import('../services/secureDriverAuth');
      secure.invalidateAuthEpoch();
      // Take reconciliation ownership too: an in-flight reconciliation
      // for this driver must not publish state, or sign anything out,
      // after the next driver logs in.
      reconcileForIdentity(null);
      await import('../services/deviceAccount').then(m=>m.revokeSuiteDeviceAccount()).catch(()=>{});
      await secure.secureSignOut().catch(() => {});
    }
    await clearDriverSession();
    setUser(null);
  }, [shiftActive, user]);

  // Single logout function for all WB S logout buttons (4 home screens, etc.).
  // RTDB writeLogoutSignal is AWAITED so it lands before this WB S session is
  // torn down — critical for the cascade signal to reach WB T / WB M / WB eW
  // before they next foreground. The previous fire-and-forget pattern dropped
  // the RTDB write whenever WB S crashed or the process ended before the
  // network call flushed (field-confirmed 2026-05-01).
  const logout = useCallback(async () => {
    // Invalidate in-flight resolve/claim so they cannot restore after logout.
    bumpAuthorityGeneration('logout');
    startShiftInFlightRef.current = false;
    abandonLatchRef.current.reset();
    setStartShiftBusy(false);
    setShiftAuthorityUi({ kind: 'legacy' });
    // Post-Trip gate for home-screen Log Out while shift still active.
    // vc51.9C: NO null-shiftId escape hatch — a lost cache key must not
    // silently skip the gate; ensurePostTripGate itself fails closed on
    // a missing id, so the GATE decides, never this caller.
    if (shiftActive && user) {
      try {
        const { createSuiteDvirGate } = await import('../services/dvirGate');
        const gate = createSuiteDvirGate({ isShiftActive: () => true });
        const post = await gate.ensurePostTripGate({ alertOnBlock: true });
        if (!post.allowed) {
          console.log('[logout] blocked — Post-Trip required before logout');
          return;
        }
      } catch (err) {
        console.warn('[logout] Post-Trip gate error (blocking logout):', err);
        return;
      }
    }
    // If shift is still active, end it as safety net before logging out.
    if (shiftActive && user) {
      try {
        const [{ fetchCompanyConfig }, { parseSuiteEnforcement }, { isEnforcedExplicitShift }, { closeEnforcedExplicit }] =
          await Promise.all([
            import('../services/companyConfig'),
            import('../services/workPeriodAuthority/suiteShiftAuthority'),
            import('../services/workPeriodAuthority/postLoginShiftRestoration'),
            import('../services/workPeriodAuthority/explicitShiftLifecycle'),
          ]);
        const cfg = user.companyId ? await fetchCompanyConfig(user.companyId) : null;
        const enforcement = parseSuiteEnforcement(cfg ?? undefined);
        if (isEnforcedExplicitShift(enforcement)) {
          const periodId = await getCurrentShiftId();
          const closed = await closeEnforcedExplicit({ periodId });
          if (closed.ok) await preparedShiftJsa.endShift(periodId).catch(()=>{});
          if (closed.ok) await endEtcForSuiteShift(user, periodId).catch(error => console.warn('[ETC] End remains pending:', String(error)));
          if (!closed.ok) {
            console.warn('[logout] closeDriverShift failed:', closed.reason);
          }
        } else {
          const shiftEndOk = await recordShiftEvent(
            'logout',
            user.driverId,
            user.legalName || user.displayName,
            user.companyId,
            'wbs',
            undefined,
            { enforcedExplicit: false, allowDirectWrite: true },
          ).catch(() => false);
          if (shiftEndOk) await preparedShiftJsa.endShift(await getCurrentShiftId()).catch(()=>{});
          if (shiftEndOk) await endEtcForSuiteShift(user, await getCurrentShiftId()).catch(error => console.warn('[ETC] End remains pending:', String(error)));
          if (!shiftEndOk) {
            console.warn('[logout] logout shift event did not persist after retry');
          }
        }
      } catch (err) {
        console.warn('[logout] shift close safety net error:', err);
      }
    }
    if (user) {
      // Write RTDB signal — apps for the same driverHash self-logout on
      // next foreground. AWAITED so the PATCH lands before tear-down.
      // Deep-link cascade was retired here on 5/2/2026: launching WB T
      // during logout pollutes Android's task stack and the prior SSO
      // ${scheme}://login intent gets re-delivered, routing WB T to its
      // SSOLogin screen which silently re-authenticates the driver.
      // Field-confirmed regression. Each target app self-detects logoutAt
      // on cold start + warm resume — no foreground-launch needed.
      await writeLogoutSignal(user.passcodeHash);
    }
    await SecureStore.deleteItemAsync('shiftStarted');
    await SecureStore.deleteItemAsync('shiftEnded');
    const returnCleared = await returnStateStore.clearAll();
    if (!returnCleared.ok) {
      console.warn('[AuthContext] logout could not clear return state:', returnCleared.reason);
    }
    await SecureStore.deleteItemAsync('activePackageId');
    clearCurrentShiftId().catch(() => {});
    // Wipe per-shift / per-session AsyncStorage state so the next login
    // starts cold. See LOGOUT_ASYNCSTORAGE_KEYS doc for what's included
    // and what survives intentionally.
    await AsyncStorage.multiRemove([...LOGOUT_ASYNCSTORAGE_KEYS]).catch(() => {});
    wbDiagLog({
      area: 'logout',
      event: 'currentShiftId.cleared',
      source: 'AuthContext.logout',
      result: 'ok',
      reason: 'logout — single awaited path (home screen Log Out button)',
      driverHash: user?.passcodeHash,
      extra: { trigger: 'logout', shiftActiveAtLogout: shiftActive },
    });
    setShiftActive(false);
    setReturningToYard(false);
    setReturnDepartTime(null);
    setActivePackageId(null);
    // End the verified Auth session BEFORE local teardown, so a driver is
    // never left signed in to Firebase with local state already cleared.
    // secureSignOut swallows an unowned/absent session and still removes the
    // legacy token material, so logout completes even if sign-out fails.
    {
      // Cancel any in-flight login FIRST, so a sign-in still resolving
      // cannot land after teardown and resurrect the identity we are
      // logging out. Then end the verified session before local cleanup.
      const secure = await import('../services/secureDriverAuth');
      secure.invalidateAuthEpoch();
      // Take reconciliation ownership too: an in-flight reconciliation
      // for this driver must not publish state, or sign anything out,
      // after the next driver logs in.
      reconcileForIdentity(null);
      await import('../services/deviceAccount').then(m=>m.revokeSuiteDeviceAccount()).catch(()=>{});
      await secure.secureSignOut().catch(() => {});
    }
    await clearDriverSession();
    setUser(null);
  }, [shiftActive, user]);

  const register = useCallback(async (displayName: string, passcode: string, companyCode: string, legalName?: string) => {
    const result = await submitRegistration({ displayName, passcode, companyCode, legalName });
    return result;
  }, []);

  const checkRegistration = useCallback(async () => {
    return checkRegistrationStatus();
  }, []);

  const completeReg = useCallback(async () => {
    const result = await completeRegistration();
    if (result.success) {
      const session = await getDriverSession();
      if (session) {
        setUser(sessionToUser(session));
      }
    }
    return { success: result.success, error: result.error };
  }, []);

  const refreshSession = useCallback(async () => {
    const session = await getDriverSession();
    if (session) {
      setUser(sessionToUser(session));
      // An SSO deep link can install a DIFFERENT driver session while
      // the provider stays mounted, so this is an identity transition too.
      reconcileForIdentity({
        driverId: session.driverId,
        companyId: session.companyId || null,
      });
    }
  }, [reconcileForIdentity]);

  const refreshShiftAuthority = useCallback(async () => {
    if (!user?.companyId) return;
    const gen = authorityGenRef.current.current();
    try {
      const [{ loadCompanyConfigResult }, { parseSuiteEnforcement }, { isEnforcedExplicitShift }, { postLoginEnforcedRestore }] =
        await Promise.all([
          import('../services/companyConfig'),
          import('../services/workPeriodAuthority/suiteShiftAuthority'),
          import('../services/workPeriodAuthority/postLoginShiftRestoration'),
          import('../services/workPeriodAuthority/explicitShiftLifecycle'),
        ]);
      const configResult = await loadCompanyConfigResult(user.companyId);
      if (configResult.kind === 'unavailable') {
        if (authorityGenRef.current.isCurrent(gen)) {
          setShiftAuthorityUi({ kind: 'unavailable', reason: 'company_config_unavailable' });
        }
        return;
      }
      const enforcement = parseSuiteEnforcement(configResult.config);
      if (!isEnforcedExplicitShift(enforcement)) {
        if (!authorityGenRef.current.isCurrent(gen)) return;
        setShiftAuthorityUi({ kind: 'legacy' });
        return;
      }
      if (!authorityGenRef.current.isCurrent(gen)) return;
      setShiftAuthorityUi(previous =>
        previous.kind === 'open' && previous.offline ? previous : { kind: 'checking' },
      );
      const ui = await postLoginEnforcedRestore({
        enforcement,
        flags: { setShiftActive, setShiftStartTime },
        gate: { isCurrent: () => authorityGenRef.current.isCurrent(gen) },
      });
      if (!authorityGenRef.current.isCurrent(gen) || !ui) return;
      setShiftAuthorityUi(ui);
    } catch (err) {
      console.warn('[AuthContext] refreshShiftAuthority failed:', err);
      if (authorityGenRef.current.isCurrent(gen)) {
        setShiftAuthorityUi({ kind: 'unavailable', reason: 'refresh_failed' });
      }
    }
  }, [user]);

  const hasSavedOfflineShift = shiftAuthorityUi.kind === 'open' && shiftAuthorityUi.offline === true;
  // NetInfo emits the current state for new listeners. Keep this subscription
  // while the same offline status persists so a failed read cannot restart it.
  useEffect(() => {
    if (!hasSavedOfflineShift) return;
    let busy = false;
    return NetInfo.addEventListener(state => {
      if (state.isConnected !== true || state.isInternetReachable === false || busy || AppState.currentState !== 'active') return;
      busy = true;
      void refreshShiftAuthority().finally(() => { busy = false; });
    });
  }, [hasSavedOfflineShift, refreshShiftAuthority]);

  // A phone waking up can reach the shift callable before its connection or
  // Firebase Auth session is ready. The failed resolve must still block Start
  // Shift, but it should recover without asking the driver to tap Retry.
  useEffect(() => {
    if (!user?.driverId || !user.companyId) {
      shiftAuthorityRetryAttemptRef.current = 0;
      return;
    }
    if (shiftAuthorityUi.kind !== 'unavailable') {
      if (shiftAuthorityUi.kind === 'open' || shiftAuthorityUi.kind === 'none' || shiftAuthorityUi.kind === 'legacy') {
        shiftAuthorityRetryAttemptRef.current = 0;
      }
      return;
    }

    let cancelled = false;
    const retry = () => {
      if (cancelled || AppState.currentState === 'background' || shiftAuthorityRetryInFlightRef.current) return;
      shiftAuthorityRetryInFlightRef.current = true;
      shiftAuthorityRetryAttemptRef.current += 1;
      void refreshShiftAuthority().finally(() => {
        shiftAuthorityRetryInFlightRef.current = false;
      });
    };
    const delayMs = Math.min(30_000, 1_500 * 2 ** Math.min(shiftAuthorityRetryAttemptRef.current, 5));
    const timer = setTimeout(retry, delayMs);
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        clearTimeout(timer);
        retry();
      }
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      foreground.remove();
    };
  }, [user?.driverId, user?.companyId, shiftAuthorityUi, refreshShiftAuthority]);

  return (
    <AuthContext.Provider value={{
      user,
      loading,
      isAuthenticated: !!user,
      shiftActive,
      shiftStartTime,
      activePackageId,
      returningToYard,
      returnDepartTime,
      shiftAuthorityUi,
      startShiftBusy,
      refreshShiftAuthority,
      login,
      startShift,
      logout,
      logoutWithCascade,
      startReturn,
      confirmArrival,
      abandonReturn,
      register,
      checkRegistration,
      completeReg,
      refreshSession,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
