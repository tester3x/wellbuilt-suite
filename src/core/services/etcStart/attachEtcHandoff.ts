/**
 * Production entry for the Suite Start Shift → ETC handoff.
 * Legacy shifts, failed claims, and stale sessions never create a request.
 * Passive resume only reconciles a request that already exists.
 */
import { ETC_RELEASE_IDENTITY, type EtcReleaseIdentity } from './etcReleaseIdentity';
import { acceptsSuiteOdometer, dispatchStoredEtcStart, unknownHandoff, type EtcHandoffResult, type EtcPort } from './etcStartDispatch';
import type { SuiteOdometerReading } from '../shiftMileage';
import { currentEtcNotice, publishEtcNotice } from './etcNoticeStore';
import {
  buildEtcStartRequest,
  newEtcRequestId,
  requestIdentityKey,
  isTerminalEtcResult,
} from './etcStartProtocol';
import {
  listEtcStartsForDriver,
  putEtcStartOnce,
  readEtcStart,
  type EtcKv,
} from './etcStartOutbox';

export interface ConfirmedClaim {
  ok: true;
  periodId: string;
}

export interface RefusedClaim {
  ok: false;
  reason: string;
}

/** Legacy, refused, and stale starts must not create an ETC request. */
export function mayEmitEtcStart(input: {
  branch: 'enforced' | 'legacy';
  claimOk: boolean;
  generationCurrent: boolean;
}): boolean {
  return input.branch === 'enforced' && input.claimOk && input.generationCurrent;
}

export async function etcHandoffThatCannotFailShift(
  run: () => Promise<EtcHandoffResult>,
): Promise<EtcHandoffResult> {
  try {
    const result = await run();
    return { ...result, blocksShift: false };
  } catch {
    return unknownHandoff('handoff_error', null);
  }
}

function publish(result: EtcHandoffResult): EtcHandoffResult {
  // No credentials or request payloads: retain the reason needed to distinguish
  // receiver rejection from a lost acknowledgement on a field device.
  console.log('[ETC start]', JSON.stringify({ periodId: result.request?.suiteShiftId,
    state: result.state, hos: result.hos, gps: result.gps, reason: result.reason,
    transport: result.transport }));
  if (result.driverText) publishEtcNotice(result.driverText);
  return result;
}

export async function attachEtcHandoff(input: {
  claim: ConfirmedClaim | RefusedClaim;
  generationCurrent: boolean;
  isCurrent?: () => boolean;
  companyId: string | null;
  driverId: string;
  nowMs: number;
  activityVisible: boolean;
  kv: EtcKv;
  port: EtcPort;
  identity?: EtcReleaseIdentity;
  timeoutMs?: number;
  newRequestId?: () => string;
  mileage?: SuiteOdometerReading;
}): Promise<EtcHandoffResult> {
  const current = () => input.generationCurrent && (input.isCurrent ? input.isCurrent() : true);
  if (!current()) return unknownHandoff('stale_generation', null, 'skipped');
  if (!input.claim.ok) return unknownHandoff(input.claim.reason || 'claim_not_accepted', null, 'skipped');
  if (!input.driverId) return unknownHandoff('no_driver', null, 'skipped');

  const identityKey = requestIdentityKey({
    companyId: input.companyId,
    driverId: input.driverId,
    suiteShiftId: input.claim.periodId,
  });
  const existing = await readEtcStart(input.kv, identityKey);
  if (!current()) return unknownHandoff('stale_generation', null, 'skipped');
  if (existing.kind === 'corrupt') {
    return publish(unknownHandoff('corrupt_outbox', null));
  }

  let stored = existing.kind === 'ok' ? existing.record : null;
  if (!stored) {
    const mileage = input.mileage && await acceptsSuiteOdometer(input.port) ? input.mileage : undefined;
    if (!current()) return unknownHandoff('stale_generation', null, 'skipped');
    const request = buildEtcStartRequest({
      requestId: input.newRequestId ? input.newRequestId() : newEtcRequestId(),
      companyId: input.companyId,
      driverId: input.driverId,
      suiteShiftId: input.claim.periodId,
      requestedAtMs: input.nowMs,
      mileage,
    });
    const wrote = await putEtcStartOnce(input.kv, request);
    if (wrote.corrupt || !wrote.record) return publish(unknownHandoff('corrupt_outbox', null));
    stored = wrote.record;
  }
  if (!current()) return unknownHandoff('stale_generation', stored.request, 'skipped');

  let result = await dispatchStoredEtcStart({
    kv: input.kv,
    stored,
    mode: 'confirmed_start',
    nowMs: input.nowMs,
    activityVisible: input.activityVisible,
    identity: input.identity ?? ETC_RELEASE_IDENTITY,
    port: input.port,
    timeoutMs: input.timeoutMs,
  });
  // Sending a PendingIntent precedes the receiver's ledger commit. Observe that
  // exact request briefly rather than leaving a successful start unconfirmed
  // until the next app resume. Observation never sends another start token.
  if (result.reason === 'observation_unconfirmed') {
    const observationStarted = Date.now();
    for (let attempt = 0; attempt < 12 && current() && Date.now() - observationStarted < 3000; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      if (!current()) break;
      const latest = await readEtcStart(input.kv, identityKey);
      if (latest.kind !== 'ok') break;
      const observed = await dispatchStoredEtcStart({
        kv: input.kv, stored: latest.record, mode: 'resume',
        nowMs: input.nowMs + Date.now() - observationStarted,
        activityVisible: input.activityVisible,
        identity: input.identity ?? ETC_RELEASE_IDENTITY, port: input.port,
        timeoutMs: Math.max(1, Math.min(input.timeoutMs ?? 4000, 3000 - (Date.now() - observationStarted))),
      });
      if (isTerminalEtcResult(observed.hos, observed.state)) { result = observed; break; }
      if (observed.state === 'unknown') { result = observed; break; }
    }
  }
  if (!current()) return unknownHandoff('stale_generation', stored.request, 'skipped');
  return publish(result);
}

export async function reconcileEtcOnResume(input: {
  currentSuiteShiftId?: string | null;
  isCurrent?: () => boolean;
  companyId: string | null;
  driverId: string;
  nowMs: number;
  activityVisible: boolean;
  kv: EtcKv;
  port: EtcPort;
  identity?: EtcReleaseIdentity;
  timeoutMs?: number;
}): Promise<EtcHandoffResult[]> {
  if (input.isCurrent && !input.isCurrent()) return [];
  if (input.currentSuiteShiftId === null) {
    if (currentEtcNotice()?.startsWith('ETC hours of service:')) publishEtcNotice(null);
    return [];
  }
  const records = await listEtcStartsForDriver(input.kv, input.driverId, input.companyId);
  if (records.length === 0) return [];
  const results: EtcHandoffResult[] = [];
  for (const stored of records) {
    if (input.isCurrent && !input.isCurrent()) break;
    if (input.currentSuiteShiftId !== undefined && stored.request.suiteShiftId !== input.currentSuiteShiftId) continue;
    const result = await dispatchStoredEtcStart({
      kv: input.kv,
      stored,
      mode: 'resume',
      nowMs: input.nowMs,
      activityVisible: input.activityVisible,
      identity: input.identity ?? ETC_RELEASE_IDENTITY,
      port: input.port,
      timeoutMs: input.timeoutMs,
    });
    if (input.isCurrent && !input.isCurrent()) break;
    results.push(publish(result));
  }
  return results;
}
