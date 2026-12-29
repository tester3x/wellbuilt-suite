package expo.modules.wbplatform

import android.content.Context
import org.json.JSONObject

// Serialized with shift start. A delayed report cannot roll a newer assignment back.
internal object ShiftAssignments {
 @Synchronized fun begin(c:Context,value:String):Boolean {
  val prefs=c.getSharedPreferences("suite_shift_units",0)
  val prior=prefs.getString("current",null)?.let { runCatching { JSONObject(it) }.getOrNull() }
  val fresh=JSONObject(value)
  if(prior!=null && prior.has("inspectionId") && sameOwner(prior,fresh))return true
  return prefs.edit().putString("current",value).commit()
 }
 private fun sameOwner(a:JSONObject,b:JSONObject)=listOf("companyId","driverId","shiftId").all{
  a.optString(it).isNotBlank() && a.optString(it)==b.optString(it)
 }
 @Synchronized fun switchUnits(c:Context,value:String):Boolean {
  if(value.length>4096)return false
  val event=JSONObject(value)
  val prefs=c.getSharedPreferences("suite_shift_units",0)
  val current=JSONObject(prefs.getString("current",null) ?: return false)
  if(!sameOwner(current,event))return false
  val id=event.getString("inspectionId")
  if(!Regex("dvir_equipment_[a-zA-Z0-9_-]{8,128}").matches(id))return false
  val truck=event.getString("truck").trim()
  val trailer=event.getString("trailer").trim()
  if(truck.isEmpty() || truck.length>100 || trailer.length>100)return false
  if(current.optString("inspectionId")==id)
   return current.getString("truck")==truck && current.getString("trailer")==trailer
  val oldTruck=current.getString("truck")
  val oldTrailer=current.getString("trailer")
  val key="switch:"+id
  if(prefs.contains(key) || event.getString("previousTruck")!=oldTruck ||
     event.getString("previousTrailer")!=oldTrailer ||
     (current.has("inspectionId") && current.getString("inspectionId")!=event.getString("previousId")))return false
  val next=JSONObject(current.toString()).put("truck",truck).put("trailer",trailer)
    .put("inspectionId",id).put("changedAt",event.getString("completedAt"))
    .put("truckChanged",current.optBoolean("truckChanged") || truck!=oldTruck)
  return prefs.edit().putString(key,event.toString()).putString("current",next.toString()).commit()
 }
}
