import AsyncStorage from '@react-native-async-storage/async-storage';
import {AppState} from 'react-native';
import type {User} from 'firebase/auth';

type Settings = Partial<Record<'truckNumber'|'trailerNumber'|'signature'|'phone'|'legalName'|'cdl'|'language',string>>;
type Snapshot = Settings & {driverId:string;companyId:string;displayName?:string;companyName?:string};
type Local = {profile?:Snapshot;pending?:Settings};
const names = ['truckNumber','trailerNumber','signature','phone','legalName','cdl','language'] as const;

// Only explicit Settings actions call save. Never publish an invoice, form,
// shift selection or a whole cached profile as a defaults update.
export function driverSettings(user:()=>User|null|undefined) {
  let tail:Promise<unknown>=Promise.resolve();
  let loading:{user:User;task:Promise<Snapshot|null>}|undefined;
  function schedule<T>(work:()=>Promise<T>) {
    const next=tail.then(work,work);
    tail=next.catch(()=>{});
    return next;
  }
  async function run(u:User,changes?:Settings,cacheOnly=false):Promise<Snapshot|null>{
    const live=()=>{if(user()!==u)throw Error('Account changed. Reopen Settings.');};
    live();
    const token=await u.getIdTokenResult();
    const {driverId,companyId,kind}=token.claims;
    if(kind!=='driver'||typeof driverId!=='string'||typeof companyId!=='string'||!companyId||!driverId)throw Error('Driver sign-in required');
    const key='wb.driver.defaults.v1/'+JSON.stringify([u.uid,companyId,driverId]);
    const local:Local=JSON.parse(await AsyncStorage.getItem(key)||'{}');
    live();
    const present=()=>local.profile ? {...local.profile,...local.pending} : local.pending ? {driverId,companyId,...local.pending}:null;
    const store=async()=>{live();await AsyncStorage.setItem(key,JSON.stringify(local));};
    if(cacheOnly)return present();
    if(changes){
      const delta:Settings={};
      for(const k of names)if(typeof changes[k]==='string' && changes[k]!==present()?.[k])delta[k]=changes[k]!.trim();
      if(!Object.keys(delta).length && !local.pending)return present();
      local.pending={...local.pending,...delta};
      await store();
    }
    const call=async(name:string,data:object)=>{
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),10000);
      try{
        live();
        const res=await fetch('https://us-central1-wellbuilt-sync.cloudfunctions.net/'+name,{
          method:'POST',headers:{Authorization:'Bearer '+token.token,'Content-Type':'application/json'},
          body:JSON.stringify({data}),signal:controller.signal});
        const body=await res.json();
        live();
        if(!res.ok||!body.result)throw Object.assign(Error('Could not sync driver settings'),{rejected:res.status>=400&&res.status<500&&res.status!==429});
        return body.result;
      }finally{clearTimeout(timer);}
    };
    try{
      if(local.pending){
        const result=await call('saveOwnDriverSettings',{companyId,driverId,changes:local.pending});
        if(result.ok!==true)throw Error('Unconfirmed driver settings');
        local.profile={...local.profile,driverId,companyId,...local.pending};
        delete local.pending;
        await store();
        if(changes)return present();
      }
      const p=await call('getOwnDriverHydration',{});
      if(p.driverId!==driverId || (p.companyId && p.companyId!==companyId))throw Object.assign(Error('Profile changed'),{rejected:true});
      const profile:Snapshot={driverId,companyId,displayName:p.displayName,companyName:p.companyName};
      for(const k of names)profile[k]=typeof p[k]==='string'?p[k]:'';
      local.profile=profile;
      await store();
      return present();
    }catch(e){
      live();
      if((e as any)?.rejected){
        delete local.pending;
        await store();
        throw e;
      }
      if(changes)throw Error('Saved on this phone. Reopen online to sync.');
      return present();
    }
  }
  function refresh(){
    const u=user();
    if(!u)return Promise.resolve(null);
    if(loading?.user===u)return loading.task;
    const task=schedule(()=>run(u)).catch(()=>null).finally(()=>{if(loading?.task===task)loading=undefined;});
    loading={user:u,task};
    return task;
  }
  return {refresh,
    async cached(){const u=user();return u?run(u,undefined,true).catch(()=>null):null;},
    save(changes:Settings){const u=user();if(!u)throw Error('Driver sign-in required');return schedule(()=>run(u,changes));},
    observe(){void refresh();const sub=AppState.addEventListener('change',s=>{if(s==='active')void refresh();});return ()=>sub.remove();},
  };
}

import {getOwnedAuth} from './firebaseAuthBoundary';
import {getFirebaseApp} from './firebaseApp';
export const settings=driverSettings(()=>getOwnedAuth(getFirebaseApp())?.currentUser);
// Match the locally confirmed shift and its signed-in driver, even offline.
export async function shiftVehicle(expected?:{shiftId:string|null;driverId:string;companyId:string}){
  try{
    const {preparedShiftJsa}=await import('./preparedShiftJsa');
    const scope=await preparedShiftJsa.equipmentScope();
    if(!scope || (expected && (expected.shiftId!==scope.shiftId ||
        expected.driverId!==scope.driverId || expected.companyId!==scope.companyId)))return null;
    const bridge=require('expo-modules-core').requireOptionalNativeModule('WellbuiltPlatform');
    const v=JSON.parse(await bridge?.readShiftUnits?.()||'null');
    if(!v||v.driverId!==scope.driverId||v.companyId!==scope.companyId||v.shiftId!==scope.shiftId||
       typeof v.truck!=='string'||typeof v.trailer!=='string')return null;
    if(JSON.stringify(await preparedShiftJsa.equipmentScope())!==JSON.stringify(scope))return null;
    return {truckNumber:v.truck,trailerNumber:v.trailer,...(v.truckChanged===true?{truckChanged:true}:{})};
  }catch{return null;}
}
