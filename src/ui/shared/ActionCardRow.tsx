// ActionCardRow — horizontal row of 3 medium action cards:
// Shift (status-aware), Timesheet (nav link), WellBuilt eQuipment (launch).
// On "Start Shift" tap, shows enhanced ShiftStartModal with vehicle info,
// odometer, and pre-trip checklist.
// On active shift tap, shows ShiftEndModal with end odometer and return options.

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, StyleSheet, Pressable, Animated, Alert, AppState, Linking } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { ownsArrivalDialog } from '@/core/services/dvirGate/arrivalFlow';
import { colors, spacing, radius, typography } from '@/core/theme';
import { useAppLauncher } from '@/core/hooks/useAppLauncher';
import { type JsaMode } from '@/core/services/companyConfig';
import { useAuth } from '@/core/context/AuthContext';
import { mayOpenStartShiftChecklist } from '@/core/services/workPeriodAuthority/postLoginShiftRestoration';
import {
  isExplicitStartShiftSuccess,
  startShiftFailureReason,
} from '@/core/services/workPeriodAuthority/shiftSessionGuards';
import ShiftStartModal, { type ShiftStartData } from './ShiftStartModal';
import ShiftEndModal from './ShiftEndModal';
import ShiftArrivalModal from './ShiftArrivalModal';
import ShiftUnavailableModal from './ShiftUnavailableModal';
import EnRouteYardCard from './EnRouteYardCard';
import { companyMode, getWorkStatus } from '@/core/services/etcStart/workStatusClient';
import { mayShowEnd, type HosClock } from '@/core/services/etcStart/workStatus';
import { createShiftAuthorityClient } from '@/core/services/workPeriodAuthority/shiftAuthorityClient';
import { getCurrentShiftId } from '@/core/services/shiftTracking';
import { subscribeEtcNotice } from '@/core/services/etcStart/etcNoticeStore';
import { runReturnTap, createReturnTapLatch, type ReturnStartResult } from '@/core/services/returnStart';
import { jsaRecoveryLabel, type BlockedJsaClose } from '@/core/services/shiftJsaClose';
import { parseIdleAdvisorReturn, type IdleAdvisorReturn } from '@/core/services/idleAdvisorLink';

interface ActionCardRowProps {
  active: boolean;
  returning: boolean;
  returnStartTime: string | null;
  shiftStartTime: string | null;
  onStartShift: (packageId?: string, mileage?: import('@/core/services/shiftMileage').SuiteOdometerReading) => Promise<{ ok: boolean; reason?: string }>;
  onStartReturn: () => Promise<ReturnStartResult>;
  onArrived: (odometerMiles?: number, reading?: import('@/core/services/shiftMileage').SuiteOdometerReading) => Promise<boolean | void>;
  jsaMode?: JsaMode;
  jsaPending?: boolean;
  onJsaLaunch?: () => void;
}

/**
 * The modal's recovery button for a blocked shift JSA. Null when there is
 * nothing extra to offer — a retry is the Confirm button the driver already has.
 */
function jsaRecoveryAction(
  block: BlockedJsaClose | null,
  onJsaLaunch?: () => void,
): { label: string; onPress: () => void } | null {
  if (!block || !onJsaLaunch) return null;
  const label = jsaRecoveryLabel(block);
  return label ? { label, onPress: onJsaLaunch } : null;
}

function formatElapsed(startIso: string): string {
  const ms = Date.now() - new Date(startIso).getTime();
  if (ms < 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

// Pulsing dot for active shift
function PulsingDot({ color }: { color: string }) {
  const [pulse] = useState(() => new Animated.Value(1));

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.3, duration: 1000, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 1000, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [pulse]);

  return (
    <Animated.View style={[s.dot, { backgroundColor: color, opacity: pulse }]} />
  );
}

/** DOT-style color: green < 8h, yellow 8-10h, red > 10h */
function getShiftColor(startIso: string | null): string {
  if (!startIso) return '#34D399';
  const hours = (Date.now() - new Date(startIso).getTime()) / 3600000;
  if (hours >= 10) return '#EF4444';
  if (hours >= 8) return '#F59E0B';
  return '#34D399';
}

export function ActionCardRow({ active, returning, returnStartTime, shiftStartTime, onStartShift, onStartReturn, onArrived, jsaMode, jsaPending, onJsaLaunch }: ActionCardRowProps) {
  const { t } = useTranslation();
  const { launchWBApp, canUseApp } = useAppLauncher();
  const { user, shiftAuthorityUi, refreshShiftAuthority, startShiftBusy } = useAuth();
  const [pendingVerification,setPendingVerification]=useState<string|null>(null);
  const [verifyAttempt,setVerifyAttempt]=useState(0);
  const preTripKey = JSON.stringify([user?.driverId, user?.companyId, shiftStartTime]);
  const [preTripVerifiedFor, setPreTripVerifiedFor] = useState<string | null>(null);
  const [preTripCheckedFor, setPreTripCheckedFor] = useState<string | null>(null);
  const resuming = useRef(false);
  const [opening, setOpening] = useState(false);
  const preTripMissing = active && preTripVerifiedFor !== preTripKey;
  const verificationPending = pendingVerification===preTripKey;
  const preTripChecking = preTripMissing && preTripCheckedFor !== preTripKey;
  useEffect(() => {
    let current = true;
    let revision = 0;
    let retry:ReturnType<typeof setTimeout>|undefined;
    const check = async (repeat=false) => {
      clearTimeout(retry);
      const request = ++revision;
      if (!active) { setPreTripVerifiedFor(null); setPreTripCheckedFor(null); return; }
      try {
        const { getCurrentShiftId } = await import('@/core/services/shiftTracking');
        const { createSuiteDvirGate } = await import('@/core/services/dvirGate');
        const id = await getCurrentShiftId();
        const gate=createSuiteDvirGate();
        const complete=id ? await gate.isPreTripComplete(id) : false;
        if(!current || request!==revision)return;
        // A signed replacement can be waiting on the ledger. Never prompt a duplicate inspection.
        const pending=!complete && (!id || !!await gate.readReplacement?.(id));
        if(!current || request!==revision)return;
        setPendingVerification(pending?preTripKey:null);
        setPreTripVerifiedFor(complete?preTripKey:null);
        setPreTripCheckedFor(preTripKey);
        if(pending && !repeat)retry=setTimeout(()=>void check(true),2500);
      } catch {
        if(!current || request!==revision)return;
        setPreTripVerifiedFor(null);
        setPendingVerification(preTripKey);
        setPreTripCheckedFor(preTripKey);
        if(!repeat)retry=setTimeout(()=>void check(true),2500);
      }
    };
    void check();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    return () => { current = false; clearTimeout(retry); sub.remove(); };
  }, [active, shiftStartTime, user?.driverId, user?.companyId, preTripKey,verifyAttempt]);
  const [elapsed, setElapsed] = useState('0:00');
  const [shiftElapsed, setShiftElapsed] = useState('0:00');
  const [dotColor, setDotColor] = useState('#34D399');
  const [showStartModal, setShowStartModal] = useState(false);
  const [showEndModal, setShowEndModal] = useState(false);
  const [idleAdvice, setIdleAdvice] = useState<IdleAdvisorReturn | null>(null);
  const [showShiftUnavailableModal, setShowShiftUnavailableModal] = useState(false);
  const [returnBusy, setReturnBusy] = useState(false);
  const returnTapLatch = useRef(createReturnTapLatch());
  const [returnError, setReturnError] = useState<string | null>(null);
  const [showArrivalModal, setShowArrivalModal] = useState(false);
  const [arrivalRecord, setArrivalRecord] = useState<import('@/core/services/dvirGate/arrivalFlow').ArrivalRecord | null>(null);
  const [postTripVerified, setPostTripVerified] = useState(false);
  const [completedArrivalRecovery, setCompletedArrivalRecovery] = useState(false);
  const [arrivalError, setArrivalError] = useState<string | null>(null);
  /**
   * The blocked shift JSA decision, when a close was refused for JSA evidence.
   * Held so the modal can offer the route out of it (Open JSA / Acknowledge /
   * Try again) instead of only naming the problem.
   */
  const [jsaBlock, setJsaBlock] = useState<BlockedJsaClose | null>(null);
  const focused = useIsFocused();
  const ownsArrival = ownsArrivalDialog(focused, active, shiftAuthorityUi, arrivalRecord);
  const idleRouteTarget = useRef<'arrival' | 'end' | 'none'>('none');
  idleRouteTarget.current = arrivalRecord ? 'arrival' : returning ? 'none' : 'end';
  useEffect(() => {
    setIdleAdvice(null);
    const receive = (url: string | null) => {
      if (!active || !url) return;
      const parsed = parseIdleAdvisorReturn(url);
      if (!parsed) return;
      setIdleAdvice(parsed);
      if (idleRouteTarget.current === 'arrival') setShowArrivalModal(true);
      if (idleRouteTarget.current === 'end') setShowEndModal(true);
    };
    const listener = Linking.addEventListener('url', event => receive(event.url));
    void Linking.getInitialURL().then(receive).catch(() => {});
    return () => listener.remove();
  }, [active, shiftStartTime, user?.driverId, user?.companyId]);
  const markArrivedBusy = useRef(false);

  useEffect(() => {
    if (shiftAuthorityUi.kind !== 'unavailable') setShowShiftUnavailableModal(false);
  }, [shiftAuthorityUi.kind]);

  /**
   * Mark Arrived now records a durable arrival and launches the governed
   * Post-Trip inspection IMMEDIATELY — before any mileage or checkbox. The old
   * order opened this modal first and asked the driver to tick a Post-Trip box
   * that nothing had verified, launching WB-E only on confirm.
   * It never closes the shift.
   */
  const handleMarkArrived = useCallback(async (endMode?: 'already_at_yard') => {
    if (markArrivedBusy.current) return;
    markArrivedBusy.current = true;
    try {
      const [{ createSuiteDvirGate }, coordinator] = await Promise.all([
        import('@/core/services/dvirGate'),
        import('@/core/services/dvirGate/arrivalCoordinator'),
      ]);
      const gate = createSuiteDvirGate({ isShiftActive: () => true });
      const result = await coordinator.markArrived(gate, { endMode });
      if (!result.arrived) {
        Alert.alert('Could not mark arrived', result.reason?.startsWith('pre_trip_') ? 'Complete the Pre-Trip DVIR for this shift first. Use Resume Pre-Trip DVIR.' : result.reason || 'Your shift is still open.');
        return;
      }
      const { readArrivalRecord } = await import('@/core/services/dvirGate/arrivalFlow');
      setArrivalRecord(await readArrivalRecord(gate.kv));
      setShowEndModal(false);
      if (result.showFinalModal) {
        // Post-Trip already satisfied for this shift — straight to the final
        // step, no relaunch of WB-E.
        setPostTripVerified(true);
        setArrivalError(null);
        setShowArrivalModal(true);
        return;
      }
      if (!result.launched) {
        // Handoff cancelled or failed: stay arrived, offer retry, and do NOT
        // present the final modal as though the inspection had passed.
        Alert.alert(
          'Post-trip inspection needed',
          (result.reason || 'The inspection app did not open.')
            + ' Your shift is still open — use End shift to retry the post-trip.',
        );
      }
      // Launched: the receipt return opens the final modal.
    } catch (err) {
      console.warn('[ActionCardRow] mark arrived failed:', err);
      Alert.alert('Could not mark arrived', 'Try again. Your shift is still open.');
    } finally {
      markArrivedBusy.current = false;
    }
  }, []);

  /** Restore the final step after a receipt return or a process restart. */
  useEffect(() => {
    if (!active || shiftAuthorityUi.kind === 'none') {
      setShowArrivalModal(false);
      setCompletedArrivalRecovery(false);
      setArrivalRecord(null);
      setPostTripVerified(false);
      setJsaBlock(null);
      setArrivalError(null);
      return;
    }
    if (!focused) return;
    let cancelled = false;
    const restore = async () => {
      try {
        const [{ createSuiteDvirGate }, coordinator] = await Promise.all([
          import('@/core/services/dvirGate'),
          import('@/core/services/dvirGate/arrivalCoordinator'),
        ]);
        const gate = createSuiteDvirGate({ isShiftActive: () => true });
        const view = await coordinator.getResumeArrivalView(gate, { shiftActive: true });
        if (cancelled) return;
        setArrivalRecord(view.show === 'none' ? null : view.record);
        setCompletedArrivalRecovery(view.show === 'final_modal' && view.preTripUnconfirmed === true);
        if (view.show === 'final_modal') {
          setPostTripVerified(true);
          if ((returning || view.record.endMode === 'already_at_yard') && !view.preTripUnconfirmed) setShowArrivalModal(true);
        }
      } catch { if (!cancelled) setCompletedArrivalRecovery(false); }
    };
    void restore();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void restore(); });
    return () => { cancelled = true; sub.remove(); };
  }, [active, returning, shiftStartTime, preTripMissing, focused, shiftAuthorityUi.kind,
    shiftAuthorityUi.kind === 'open' ? shiftAuthorityUi.periodId : null]);
  const [startConfirmBusy, setStartConfirmBusy] = useState(false);
  const [etcNotice, setEtcNotice] = useState<string | null>(null);
  useEffect(() => subscribeEtcNotice(setEtcNotice), []);
  const canOpenChecklist = mayOpenStartShiftChecklist(shiftAuthorityUi);
  const claimBusy = startShiftBusy || startConfirmBusy;
  // (Pre-shift JSA preview breadcrumb + banner removed 2026-05-01. The
  // Preview-JSA-from-Start-Shift-modal flow caused two field-confirmed
  // bugs: signed JSAs scoped to the wrong shiftId, and the modal closing
  // on backgrounding to WB JSA. See ShiftStartModal jsa-explainer comment
  // for context.)

  // Tick shift timer while active
  useEffect(() => {
    if (!active || !shiftStartTime) return;
    setShiftElapsed(formatElapsed(shiftStartTime));
    setDotColor(getShiftColor(shiftStartTime));
    const interval = setInterval(() => {
      setShiftElapsed(formatElapsed(shiftStartTime));
      setDotColor(getShiftColor(shiftStartTime));
    }, 1000);
    return () => clearInterval(interval);
  }, [active, shiftStartTime]);

  // Tick return timer while returning
  useEffect(() => {
    if (!returning || !returnStartTime) return;
    setElapsed(formatElapsed(returnStartTime));
    const interval = setInterval(() => setElapsed(formatElapsed(returnStartTime)), 1000);
    return () => clearInterval(interval);
  }, [returning, returnStartTime]);

  // ── Shift card press handler ──
  const viewerShiftDisabled = user?.role === 'viewer';
  const handleShiftPress = () => {
    if (viewerShiftDisabled) return;
    if (preTripMissing) { void resumePreTrip(); return; }
    if (arrivalRecord?.endMode === 'already_at_yard') {
      void handleMarkArrived('already_at_yard');
    } else if (returning) {
      // Returning to yard — branded arrival confirmation with post-trip checklist
      setShowArrivalModal(true);
    } else if (active) {
      // Active shift — show end shift modal
      setShowEndModal(true);
    } else {
      // Authority must clear before checklist (enforced explicit_shift).
      if (shiftAuthorityUi.kind === 'checking') {
        return;
      }
      if (shiftAuthorityUi.kind === 'unavailable') {
        setShowShiftUnavailableModal(true);
        return;
      }
      if (shiftAuthorityUi.kind === 'open') {
        // Server says open but local UI inactive — refresh to restore.
        void refreshShiftAuthority();
        return;
      }
      if (!canOpenChecklist) return;
      setShowStartModal(true);
    }
  };

  // ── Start shift confirmed ──
  // Only explicit { ok: true } proceeds. null/undefined/malformed = failure.
  // Single-flight: in-flight second confirms are no-ops (AuthContext + local busy).
  const handleStartConfirm = async (data: ShiftStartData) => {
    if (claimBusy) return;
    setStartConfirmBusy(true);
    try {
      let result: { ok: boolean; reason?: string };
      try {
        const { suiteOdometerReading } = await import('@/core/services/shiftMileage');
        result = await onStartShift(data.packageId || undefined, suiteOdometerReading(data.truckNumber, data.startOdometer));
      } catch (err) {
        console.warn('[ActionCardRow] startShift threw:', err);
        Alert.alert('Could not start shift', 'start failed');
        return;
      }
      if (!isExplicitStartShiftSuccess(result)) {
        const reason = startShiftFailureReason(result);
        // in_flight: silent (first confirm owns the op)
        if (reason !== 'in_flight') {
          Alert.alert('Could not start shift', reason.replace(/_/g, ' '));
        }
        return;
      }
      const { getCurrentShiftId } = await import('@/core/services/shiftTracking');
      const { START_ODOMETER_KEY } = await import('@/core/services/shiftMileage');
      const kv = (await import('@react-native-async-storage/async-storage')).default;
      const suiteShiftId = await getCurrentShiftId();
      if (suiteShiftId && user?.driverId && user.companyId) {
        try {
          const { requireOptionalNativeModule } = await import('expo-modules-core');
          const bridge = requireOptionalNativeModule<{saveShiftUnits(value:string):Promise<boolean>}>('WellbuiltPlatform');
          if (bridge && !await bridge.saveShiftUnits(JSON.stringify({
            shiftId:suiteShiftId, companyId:user.companyId, driverId:user.driverId,
            truck:data.truckNumber.trim(), trailer:data.trailerNumber.trim(),
          }))) throw new Error('storage');
        } catch { console.warn('[Suite-DVIR] Shift units unavailable'); }
      }
      try {
        if (suiteShiftId && user?.companyId && user.driverId) {
          await kv.setItem(START_ODOMETER_KEY, JSON.stringify({ companyId: user.companyId, driverId: user.driverId, suiteShiftId, reading: data.startOdometer, truckNumber: data.truckNumber }));
        } else await kv.removeItem(START_ODOMETER_KEY);
      } catch (error) { console.warn('[ShiftMileage] Optional starting odometer was not retained:', String(error)); }
      setShowStartModal(false);
      // Force Pre-Trip only after successful claim/adoption (still under busy).
      try {
        const { createSuiteDvirGate } = await import('@/core/services/dvirGate');
        const gate = createSuiteDvirGate({ isShiftActive: () => true });
        await gate.ensurePreTripGate({ alertOnBlock: true });
      } catch (err) {
        console.warn('[ActionCardRow] Pre-Trip gate launch failed:', err);
      }
    } finally {
      setStartConfirmBusy(false);
    }
  };

  // ── End shift: return to yard ──
  // The confirmation is dismissed ONLY after the return has actually been
  // accepted. v49 closed it first and discarded the result, so a refused
  // return dropped the driver back to Home with an open shift, no return and
  // no error — and no way forward through End Shift / logout. All of the tap
  // behaviour lives in runReturnTap so it is covered by returnStart.test.ts.
  const handleReturnToYard = async () => {
    if (preTripMissing) { setReturnError('Complete the Pre-Trip DVIR for this shift first. Use Resume Pre-Trip DVIR.'); return; }
    await runReturnTap({
      latch: returnTapLatch.current,
      start: onStartReturn,
      onStarted: () => setShowEndModal(false),
      onBusyChange: setReturnBusy,
      onError: setReturnError,
      report: (diagnosis) => {
        // Give a refused return somewhere durable to go: before this, the
        // reason was a console.warn on the device only, so a backend refusal
        // could not be told from a dead network without reading the tablet.
        void import('@/core/services/wbDiagLog')
          .then(({ wbDiagLog }) => wbDiagLog({
            area: 'shift',
            event: 'returnToYard.refused',
            source: 'ActionCardRow.handleReturnToYard',
            result: 'error',
            reason: diagnosis.code,
            extra: { recovery: diagnosis.recovery, retryable: diagnosis.retryable },
          }))
          .catch(() => {});
      },
    });
  };


  const handleAlreadyAtYard = async () => {
    if (preTripMissing) { setReturnError('Complete the Pre-Trip DVIR for this shift first.'); return; }
    if (!returnTapLatch.current.tryAcquire()) return;
    setReturnBusy(true); setReturnError(null);
    try { await handleMarkArrived('already_at_yard'); }
    finally { returnTapLatch.current.release(); setReturnBusy(false); }
  };

  // ── Shift card state ──
  let shiftIcon: keyof typeof MaterialCommunityIcons.glyphMap = 'play-circle-outline';
  let shiftLabel = t('shift.startShift');
  let shiftSub = t('shift.tapToClockIn');
  let shiftColor: string = colors.brand.accent;
  let shiftBorder = `${colors.brand.accent}30`;
  let showDot = false;
  let shiftDisabled = false;

  if (viewerShiftDisabled) {
    shiftLabel = 'Driver shifts';
    shiftSub = 'Unavailable for viewer accounts';
    shiftColor = colors.text.muted;
    shiftBorder = colors.border.subtle;
    shiftDisabled = true;
  } else if (returning) {
    shiftIcon = 'truck';
    shiftLabel = t('shift.returning');
    shiftSub = elapsed;
    shiftColor = '#F59E0B';
    shiftBorder = 'rgba(245, 158, 11, 0.3)';
  } else if (active) {
    shiftIcon = 'clock-outline';
    shiftLabel = shiftElapsed;
    shiftSub = shiftAuthorityUi.kind === 'open' && shiftAuthorityUi.offline ? 'Offline · saved shift' : t('shift.tapToEndShort');
    shiftColor = dotColor;
    shiftBorder = `${dotColor}40`;
    showDot = true;
  } else if (shiftAuthorityUi.kind === 'checking') {
    shiftLabel = 'Checking…';
    shiftSub = 'Shift status';
    shiftColor = colors.text.muted;
    shiftBorder = colors.border.subtle;
    shiftDisabled = true;
  } else if (shiftAuthorityUi.kind === 'unavailable') {
    shiftLabel = 'Unavailable';
    shiftSub = 'Tap to retry';
    shiftColor = '#F59E0B';
    shiftBorder = 'rgba(245, 158, 11, 0.3)';
  }

  if (preTripMissing) {
    shiftDisabled = true;
    shiftSub = preTripChecking ? 'Checking Pre-Trip…' : completedArrivalRecovery ? 'Finish shift' : verificationPending ? 'Verifying Pre-Trip' : 'Finish Pre-Trip';
  }

  const openCompletedArrival = async () => {
    try {
      const [{ createSuiteDvirGate }, coordinator] = await Promise.all([
        import('@/core/services/dvirGate'), import('@/core/services/dvirGate/arrivalCoordinator'),
      ]);
      const view = await coordinator.getResumeArrivalView(createSuiteDvirGate({ isShiftActive: () => active }), { shiftActive: active });
      if (view.show !== 'final_modal' || !view.preTripUnconfirmed) {
        setCompletedArrivalRecovery(false);
        Alert.alert('Shift still open', 'The completed Post-Trip could not be confirmed for this arrival. Reconnect and try again.');
        return;
      }
      setPostTripVerified(true);
      setArrivalRecord(view.record);
      setArrivalError(null);
      setShowArrivalModal(true);
    } catch {
      Alert.alert('Shift still open', 'Could not verify the completed Post-Trip. Try again.');
    }
  };
  const resumePreTrip = async () => {
    if (resuming.current || preTripChecking || !user || !active) return;
    if (completedArrivalRecovery) return openCompletedArrival();
    resuming.current = true;
    setOpening(true);
    try {
      const { resumeCurrentInspection } = await import('@/core/services/dvirGate/resumeCurrentInspection');
      const result = await resumeCurrentInspection(user, active, undefined, 'pre_trip');
      if (result === 'complete') setPreTripVerifiedFor(preTripKey);
      else if (result === 'finish_shift') await openCompletedArrival();
      else if (result !== 'launched') throw new Error('shift changed');
    } catch {
      Alert.alert('Could not reopen Pre-Trip', 'Your shift is still open. Please try Resume Pre-Trip again.');
    } finally {
      resuming.current = false;
      setOpening(false);
    }
  };
  const preTripRecovery = preTripMissing && !preTripChecking && verificationPending && !completedArrivalRecovery ?
    <View><Text style={s.etcNotice}>Shift active · Waiting for inspection verification</Text>
      <Pressable accessibilityRole="button" onPress={()=>{setPreTripCheckedFor(null);setVerifyAttempt(n=>n+1);}} style={{padding:14}}>
        <Text style={{color:colors.brand.accent,textAlign:'center',fontWeight:'700'}}>Check again</Text>
      </Pressable>
    </View> : preTripMissing && !preTripChecking && <View>
    {completedArrivalRecovery && <Text style={s.etcNotice}>Post-Trip is complete. Pre-Trip was not confirmed. Finish ending this shift without marking Pre-Trip complete.</Text>}
    {!completedArrivalRecovery && <Text style={s.etcNotice}>Shift active • Pre-Trip incomplete</Text>}
    <Pressable accessibilityRole="button" disabled={opening} onPress={() => void resumePreTrip()} style={{padding:16,borderWidth:1,borderColor:colors.brand.accent,borderRadius:12,marginTop:10}}>
      <Text style={{color:colors.brand.accent,textAlign:'center',fontWeight:'700'}}>{completedArrivalRecovery ? 'Finish ending shift' : opening ? 'Opening Pre-Trip…' : 'Resume Pre-Trip DVIR'}</Text>
    </Pressable>
  </View>;
  const arrivalModal = (
    <ShiftArrivalModal
          visible={showArrivalModal && ownsArrival}
          idleAdvice={idleAdvice}
          onOpenIdleAdvisor={() => void Linking.openURL('wbidle://profile').catch(() => Alert.alert('Idle Advisor unavailable', 'You can still finish ending this shift.'))}
          onClose={() => { setShowArrivalModal(false); setJsaBlock(null); }}
          onConfirm={async (miles, reading, truckSwapped) => {
            if (!ownsArrival) return false;
            // Only this submit closes the shift, and only once every condition
            // holds: a verified Post-Trip receipt for THIS shift, the driver's
            // paperwork confirmation, and valid miles.
            try {
              setArrivalError(null);
              setJsaBlock(null);
              const [{ createSuiteDvirGate }, coordinator] = await Promise.all([
                import('@/core/services/dvirGate'),
                import('@/core/services/dvirGate/arrivalCoordinator'),
              ]);
              const gate = createSuiteDvirGate({ isShiftActive: () => true });
              const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
              const { suiteShiftJsaCloseGate } = await import('@/core/services/shiftJsaCloseLive');
              const result = await coordinator.finalizeArrival(gate, {
                paperworkConfirmed: true, // the modal enables submit only when ticked
                odometerMiles: miles,
                endReading: reading,
                truckSwapped,
                close: async (m) => (await onArrived(m, reading)) !== false,
                // The shift JSA rule, checked HERE because this is the only
                // place the shift closes. The gate it replaces sat on Log Out,
                // which runs after finalization.
                jsaGate: suiteShiftJsaCloseGate,
                // Trip distance must never become the next truck odometer.

              });
              if (!result.ok) {
                // A JSA block carries the server-truthful reason and the route
                // out of it. Never collapsed into the generic close failure.
                if (result.jsa?.kind === 'blocked') {
                  setJsaBlock(result.jsa);
                  setArrivalError(result.jsa.message);
                  return false;
                }
                const message = result.reason === 'post_trip_missing'
                  ? 'The post-trip inspection for this shift is not recorded yet. Your shift is still open.'
                  : result.reason === 'odometer_invalid'
                    ? 'Check total miles (0–5000 whole miles). Your shift is still open.'
                    : 'Could not confirm the shift ended. Check your shift status before retrying.';
                setArrivalError(message);
                return false; // keep the modal open and recoverable
              }
              setJsaBlock(null);
              setShowArrivalModal(false);
              await gate.clearDvirRoutingAfterFinalization().catch(() =>
                console.warn('[Arrival] Closed shift, pending route cleanup failed'));
              return true;
            } catch (err) {
              console.warn('[ActionCardRow] arrival confirm failed:', err);
              setArrivalError('Could not confirm the shift ended. Check your shift status before retrying.');
              return false;
            }
          }}
          postTripVerified={postTripVerified}
          preTripUnconfirmed={completedArrivalRecovery}
          errorText={arrivalError}
          recoveryAction={jsaRecoveryAction(jsaBlock, onJsaLaunch)}
          returnStartTime={returnStartTime}
          arrivalRecord={arrivalRecord}
        />
  );

  const [clock, setClock] = useState<HosClock>('unknown');
  const [handoffError, setHandoffError] = useState(false);
  const endPress = useRef(handleShiftPress);
  endPress.current = handleShiftPress;
  const authorityKind = shiftAuthorityUi.kind;
  const workPeriod = shiftAuthorityUi.kind === 'open' ? shiftAuthorityUi.periodId : '';
  useEffect(() => {
    const company = user?.companyId;
    const driver = user?.driverId;
    setClock('unknown');
    setHandoffError(false);
    if (!company || !driver || viewerShiftDisabled || !['open','none','legacy'].includes(authorityKind)) return;
    let cancelled = false, busy = false;
    let mode: Awaited<ReturnType<typeof companyMode>> | undefined;
    const refresh = async (force=false) => {
      if (busy || cancelled || AppState.currentState !== 'active') return;
      busy = true;
      try {
        const period = workPeriod || (active ? await getCurrentShiftId() : '') || '';
        if (active && !period) return;
        if (force || !mode) mode = await companyMode(company,driver);
        if (cancelled) return;
        const result = await getWorkStatus(company,driver,period,mode);
        if (cancelled) return;
        setClock(result.hos);
        if (!result.requested || !active || mode === 'independent') return;
        setHandoffError(true);
        const confirmed = await createShiftAuthorityClient().resolve();
        if (cancelled || !mayShowEnd(result.requested,period,confirmed) || AppState.currentState !== 'active') return;
        const ack = await getWorkStatus(company,driver,period,mode,true);
        if (cancelled || !ack.requested || AppState.currentState !== 'active') return;
        setHandoffError(false);
        endPress.current();
      } catch { if (!cancelled) setClock('unknown'); }
      finally { busy = false; }
    };
    void refresh(true);
    const timer = setInterval(() => { void refresh(); }, 10000);
    const resume = AppState.addEventListener('change',state => { if (state === 'active') void refresh(true); });
    return () => { cancelled = true; clearInterval(timer); resume.remove(); };
  }, [user?.companyId,user?.driverId,active,authorityKind,workPeriod,viewerShiftDisabled]);
  const workLabel = authorityKind === 'checking' ? 'Checking…' : authorityKind === 'unavailable'
    ? 'Unavailable' : active || workPeriod ? (returning ? 'Returning' : 'On shift') : 'Off shift';
  const statusRow = !viewerShiftDisabled && <View>
    <View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',paddingHorizontal:4,marginTop:8}}>
      <Text style={{color:colors.text.primary,fontWeight:'600'}}>Suite · {workLabel}</Text>
      <Text style={{color:colors.text.primary,fontWeight:'600'}}>ETC HOS · {clock === 'off' ? 'Stopped' : clock === 'running' ? 'Running' : 'Unavailable'}</Text>
    </View>
    {handoffError && <Text style={s.etcNotice}>Checking your shift. If it stays open, use the shift card to finish in Suite.</Text>}
    {etcNotice && (clock === 'unknown' || !etcNotice.startsWith('ETC hours of service:')) ?
      <Text style={s.etcNotice}>{etcNotice}</Text> : null}
  </View>;

  // When returning to yard, show full-width en route card instead of 3-card row
  if (returning && !viewerShiftDisabled) {
    return (
      <View>
        <EnRouteYardCard
          returnStartTime={returnStartTime}
          onArrived={() => handleMarkArrived()}
          arrivalDisabled={preTripMissing}
        />
        {preTripRecovery}
      {statusRow}

        {arrivalModal}
      </View>
    );
  }

  return (
    <View>
      <View style={s.row}>
        {/* Shift Card */}
        <Pressable
          onPress={handleShiftPress}
          disabled={shiftDisabled}
          accessibilityRole="button"
          accessibilityState={{ disabled: shiftDisabled }}
          style={[s.card, { borderColor: shiftBorder, opacity: shiftDisabled ? 0.7 : 1 }]}
        >
          <MaterialCommunityIcons name={shiftIcon} size={28} color={shiftColor} />
          <Text style={[s.label, { color: shiftColor }]}>{shiftLabel}</Text>
          <Text style={[s.sub, { color: shiftColor, opacity: 0.6 }]}>{shiftSub}</Text>
          {showDot && <PulsingDot color={shiftColor} />}
        </Pressable>

        {/* Timesheet Card */}
        <Pressable onPress={() => router.push('/timesheet')} style={[s.card, s.cardTimesheet]}>
          <MaterialCommunityIcons name="cash-multiple" size={28} color="#34D399" />
          <Text style={[s.label, { color: '#34D399' }]}>{t('actionCard.timesheet')}</Text>
          <Text style={[s.sub, { color: 'rgba(52, 211, 153, 0.6)' }]}>{t('actionCard.viewPay')}</Text>
        </Pressable>

        {/* WellBuilt eQuipment — launches com.wellbuilt.equipment only (no eWallet fallback) */}
        <Pressable
          onPress={() => launchWBApp({
            name: 'WellBuilt eQuipment',
            scheme: 'wbequipment',
            androidPackage: 'com.wellbuilt.equipment',
          })}
          disabled={!canUseApp({scheme:'wbequipment'})}
          style={[s.card, s.cardWallet, !canUseApp({scheme:'wbequipment'}) && {opacity:0.35}]}
        >
          <MaterialCommunityIcons name="truck" size={28} color={colors.brand.accent} />
          <Text style={[s.label, { color: colors.brand.accent }]}>{t('actionCard.eEquipment')}</Text>
          <Text style={[s.sub, { color: colors.text.muted }]}>{t('actionCard.equipmentSub')}</Text>
        </Pressable>
      </View>
      {preTripRecovery}
      {active && !viewerShiftDisabled && !preTripMissing && shiftAuthorityUi.kind==='open' && canUseApp({scheme:'wbequipment'}) &&
        <Pressable accessibilityRole="button" onPress={()=>void Linking.openURL('wbequipment://equipment-inspection?switching=1').catch(()=>Alert.alert('Switch Equipment','Open WB Equipment and choose Switch Equipment.'))}
          style={{alignItems:'center',justifyContent:'center',flexDirection:'row',gap:8,paddingVertical:12,marginTop:8,borderRadius:12,borderWidth:1,borderColor:colors.brand.accent}}>
          <MaterialCommunityIcons name="truck-fast-outline" size={21} color={colors.brand.accent}/>
          <Text style={{color:colors.brand.accent,fontWeight:'700'}}>Switch Equipment</Text>
        </Pressable>}
      {preTripMissing && !preTripChecking && !verificationPending && !completedArrivalRecovery && !returning && shiftAuthorityUi.kind === 'open' && <Pressable accessibilityRole="button" onPress={() => router.push('/cancel-unstarted-shift' as never)} style={{padding:14}}>
        <Text style={{color:colors.text.muted,textAlign:'center'}}>Cancel unstarted shift</Text>
      </Pressable>}
      {statusRow}

      {/* JSA Required banner + JsaChoiceModal both removed (4/24/2026).
          The per-job-close JSA gate in WB T owns the prompt; shift-start
          + home-screen are silent. Drivers can still launch the JSA app
          early via the application grid. */}

      {arrivalModal}

      {/* ── Enhanced Shift Start Modal ── */}
      <ShiftStartModal
        visible={showStartModal}
        onClose={() => {
          if (claimBusy) return;
          setShowStartModal(false);
        }}
        onConfirm={handleStartConfirm}
        confirming={claimBusy}
      />

      {/* ── Enhanced Shift End Modal ── */}
      <ShiftEndModal
        visible={showEndModal}
        onClose={() => { if (!returnTapLatch.current.held()) { setShowEndModal(false); setReturnError(null); } }}
        onReturnToYard={handleReturnToYard}
        onAlreadyAtYard={handleAlreadyAtYard}
        busy={returnBusy}
        error={returnError}
        shiftStartTime={shiftStartTime}
        idleAdvice={idleAdvice}
        onOpenIdleAdvisor={() => void Linking.openURL('wbidle://profile').catch(() => Alert.alert('Idle Advisor unavailable', 'Install WellBuilt Idle Advisor to get a weather-based suggestion. You can still close this shift.'))}
      />
      <ShiftUnavailableModal
        visible={showShiftUnavailableModal && shiftAuthorityUi.kind === 'unavailable'}
        onClose={() => setShowShiftUnavailableModal(false)}
        onRetry={() => { void refreshShiftAuthority(); }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  etcNotice: {
    color: colors.text.muted,
    fontSize: 12,
    marginTop: 6,
    paddingHorizontal: 4,
  },
  jsaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f59e0b',
    borderRadius: radius.lg,
    padding: 14,
    marginBottom: spacing.md,
    marginTop: -spacing.sm,
  },
  jsaBannerTitle: {
    color: '#000',
    fontSize: 15,
    fontWeight: '700',
  },
  jsaBannerSub: {
    color: 'rgba(0,0,0,0.6)',
    fontSize: 12,
    marginTop: 1,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  card: {
    flex: 1,
    backgroundColor: colors.bg.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 110,
  },
  cardTimesheet: {
    borderColor: 'rgba(52, 211, 153, 0.2)',
  },
  cardWallet: {
    borderColor: `${colors.brand.accent}20`,
  },
  label: {
    ...typography.bodySmall,
    fontWeight: '700',
    marginTop: spacing.sm,
    textAlign: 'center',
  },
  sub: {
    ...typography.caption,
    marginTop: 2,
    textAlign: 'center',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: spacing.xs,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 6,
    marginTop: spacing.xs,
  },
  badgeText: {
    color: '#000',
    fontSize: 11,
    fontWeight: '700',
  },
});
