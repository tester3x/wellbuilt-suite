import AsyncStorage from '@react-native-async-storage/async-storage';
import {settings, shiftVehicle} from './driverSettings';

export interface DriverProfile {
  displayName: string;
  legalName?: string;
  phone?: string;
  cdl?: string;
  signature?: string; // base64 PNG
  language: 'en' | 'es';
  companyId?: string;
  companyName?: string;
}

export interface VehicleInfo {
  truckNumber: string;
  trailerNumber: string;
  truckChanged?: boolean;
}


export async function loadDriverProfile(_hash:string):Promise<DriverProfile|null>{
  const p=await settings.refresh();
  return p ? {...p,displayName:p.displayName||'',language:p.language==='es'?'es':'en'} : null;
}
export async function saveDriverProfile(_hash:string, updates:Partial<DriverProfile>){
  await settings.save(updates);
  return true;
}
export async function loadVehicleInfo(_hash:string, defaultsOnly=false):Promise<VehicleInfo>{
  if(!defaultsOnly){
    const current=await shiftVehicle();
    if(current)return current;
  }
  const p=defaultsOnly ? await settings.refresh() : await settings.cached() || await settings.refresh();
  return {truckNumber:p?.truckNumber||'',trailerNumber:p?.trailerNumber||''};
}
export async function saveVehicleInfo(_hash:string,info:Partial<VehicleInfo>){
  await settings.save(info);
}
export async function clearProfileCache(){
  // Retire unscoped caches from older versions. New snapshots are driver-bound.
  await AsyncStorage.multiRemove(['wellbuilt-driver-profile','wellbuilt-vehicle-info']).catch(()=>{});
}
