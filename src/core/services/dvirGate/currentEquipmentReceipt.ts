import { getAuditAwareFunctions } from '../firebaseApp';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseApp, FIREBASE_REGION } from '../firebaseApp';
import { getOwnedVerifiedIdentity } from '../firebaseAuthBoundary';
import type { PhaseCompletionReceipt } from './receiptTypes';

// Share only overlapping reads. Never memoize a completion across visits or truck changes.
const pending = new Map<string, Promise<Record<string, any>>>();

/** A prior vehicle's cached receipt cannot satisfy the replacement vehicle. */
export async function isCurrentEquipmentReceipt(receipt: PhaseCompletionReceipt): Promise<boolean> {
  try {
    const app = getFirebaseApp();
    const who = await getOwnedVerifiedIdentity(app);
    if (who?.kind !== 'driver' || !who.driverId || !who.companyId || receipt.driverHash !== who.driverId) return false;
    const key = JSON.stringify([who.uid, who.companyId, who.driverId, receipt.shiftId]);
    let request = pending.get(key);
    if (!request) {
      request = httpsCallable(getAuditAwareFunctions(app, FIREBASE_REGION), 'resolveDriverDvirStatus', { timeout: 15000 })({
        expectedDriverId: who.driverId, expectedCompanyId: who.companyId, shiftId: receipt.shiftId,
      }).then(response => response.data as Record<string, any>).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    const ledger = await request;
    const current = await getOwnedVerifiedIdentity(app);
    if (current?.kind !== 'driver' || current.uid !== who.uid || current.companyId !== who.companyId || current.driverId !== who.driverId) return false;
    const phase = receipt.phase === 'pre_trip' ? ledger?.preTrip : ledger?.postTrip;
    return ledger?.protocolVersion === 1 && ledger.driverId === who.driverId && ledger.companyId === who.companyId
      && ledger.shiftId === receipt.shiftId && phase?.inspectionId === receipt.inspectionId
      && phase.completedAt === receipt.completedAt;
  } catch { return false; } // Unverified completion never ends a shift.
}
