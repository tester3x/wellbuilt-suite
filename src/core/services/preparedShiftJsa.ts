import { getAuditAwareFunctions } from './firebaseApp';
import {httpsCallable} from 'firebase/functions';
import {getFirebaseApp} from './firebaseApp';
import {getOwnedAuth} from './firebaseAuthBoundary';
export const preparedShiftJsa=require('../../../modules/wellbuilt-platform/preparedJsa').createNativePreparedJsa({
 user:()=>getOwnedAuth(getFirebaseApp())?.currentUser,
 call:async(body:unknown)=>(await httpsCallable(getAuditAwareFunctions(getFirebaseApp()),'jsaOfflineShift',{timeout:15000})(body)).data,
});
const preparations = new Map<string, Promise<boolean>>();
export function prepareShiftJsa(shiftId?: string) {
 const uid = getOwnedAuth(getFirebaseApp())?.currentUser?.uid;
 if (!uid) return Promise.resolve(false);
 const key = JSON.stringify([uid, shiftId]);
 const existing = preparations.get(key);
 if (existing) return existing;
 const work = (async () => {
  if (shiftId) await preparedShiftJsa.confirmShift(shiftId, { uid });
  const grant = await preparedShiftJsa.preload({ shiftId, expectedUid: uid, reuseMs: 300000 });
  return !shiftId || grant.shiftId === shiftId;
 })().catch(() => false).finally(() => preparations.delete(key));
 preparations.set(key, work);
 return work;
}
