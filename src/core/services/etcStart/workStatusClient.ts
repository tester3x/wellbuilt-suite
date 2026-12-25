import AsyncStorage from '@react-native-async-storage/async-storage';
import { getFirebaseApp } from '../firebaseApp';
import { getOwnedIdToken, getOwnedVerifiedIdentity } from '../firebaseAuthBoundary';
import { auditFetch } from '../rolloverAudit';
import { createEtcPort } from './etcProduction';
import { readClock, workMode, type WorkMode } from './workStatus';

export async function companyMode(companyId: string, driverId: string): Promise<WorkMode> {
  const key = 'etc-end-mode:' + JSON.stringify([companyId,driverId]);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const app = getFirebaseApp();
    const owner = await getOwnedVerifiedIdentity(app);
    if (!owner || owner.companyId !== companyId || owner.driverId !== driverId) throw Error('owner');
    const token = await getOwnedIdToken(app);
    if (!token) throw Error('session');
    const response = await auditFetch('https://firestore.googleapis.com/v1/projects/wellbuilt-sync/databases/(default)/documents/companies/' +
      encodeURIComponent(companyId) + '?mask.fieldPaths=etcEndMode', {
        headers:{Authorization:'Bearer ' + token}, signal:controller.signal,
      });
    if (!response.ok || (await getOwnedVerifiedIdentity(app))?.uid !== owner.uid) throw Error('unavailable');
    const mode = workMode((await response.json()).fields?.etcEndMode?.stringValue);
    await AsyncStorage.setItem(key, mode).catch(()=>{});
    return mode;
  } catch {
    return workMode(await AsyncStorage.getItem(key).catch(()=>null));
  } finally { clearTimeout(timeout); }
}

export async function getWorkStatus(companyId: string, driverId: string, suiteShiftId: string,
  mode: WorkMode, ack=false) {
  const result = await createEtcPort(true).call('workStatus',
    JSON.stringify({version:1, companyId, driverId, suiteShiftId, mode, ack}));
  return readClock(result.ok ? result.response : null, suiteShiftId);
}
