package expo.modules.wbplatform
import android.content.Context
import android.net.Uri
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
class WellbuiltPlatformModule:Module(){
 private var accountObserver:ContentObserver?=null
 private var connectivity:ConnectivityManager?=null
 private var callback:ConnectivityManager.NetworkCallback?=null
 private fun reachable():Boolean {val m=connectivity?:context().getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager;val caps=m.getNetworkCapabilities(m.activeNetwork);return caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)==true&&caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)}
 private fun context()=appContext.reactContext ?: throw IllegalStateException("unavailable")
 private fun latest(c:Context):String? {
  val records=mutableListOf<String>();AccountStore.read(c)?.let{records.add(it)}
  for(pkg in AccountTrust.pins.keys){
   if(pkg==c.packageName||!AccountTrust.trusted(c,pkg))continue
   try {
    val authority=pkg+".wbplatform"
    if(c.packageManager.resolveContentProvider(authority,0)?.packageName!=pkg)continue
    c.contentResolver.call(Uri.parse("content://"+authority),"read",null,null)?.getString("record")?.let{records.add(it)}
   }catch(_:Exception){ }
  }
  return records.filter{try{JSONObject(it).getJSONObject("access").getLong("establishedAtMs")>0}catch(_:Exception){false}}
   .maxWithOrNull(compareBy<String>{JSONObject(it).getJSONObject("access").getLong("establishedAtMs")}
    .thenBy{JSONObject(it).getJSONObject("access").getString("grantId")}
    .thenBy{if(JSONObject(it).optBoolean("revoked",false))1 else 0}
    .thenBy{JSONObject(it).getJSONObject("access").optLong("checkedAtMs",0)})
 }
 /** Discover peers outside every local account monitor. Holding A's store
  * while reading B lets concurrent B->A publication deadlock across Binder. */
 private fun mutateAccount(c:Context,expectedGrant:String?,mutation:(String?)->String?):Boolean {
  repeat(3){
   val before=AccountStore.read(c)
   val current=latest(c)
   val id=current?.let{JSONObject(it).getJSONObject("access").getString("grantId")}
   if(id!=expectedGrant)return false
   val raw=mutation(current) ?: return false
   if(current!=null){
    val previous=JSONObject(current);val candidate=JSONObject(raw)
    val a=previous.getJSONObject("access");val b=candidate.getJSONObject("access")
    val previousOwner=a.getJSONObject("owner");val nextOwner=b.getJSONObject("owner")
    val sameOwner=listOf("uid","driverId","companyId").all{previousOwner.getString(it)==nextOwner.getString(it)}
    if(!AccountRecordPolicy.mayReplace(a.getString("grantId")==b.getString("grantId"),sameOwner,
      previous.optBoolean("revoked",false),candidate.optBoolean("revoked",false),
      a.optLong("checkedAtMs",0),b.optLong("checkedAtMs",0)))return false
   }
   if(AccountStore.writeIfUnchanged(c,before,raw)){
    AccountStore.notifyChanged(c)
    return true
   }
  }
  return false
 }
 override fun definition()=ModuleDefinition {
  Name("WellbuiltPlatform")
  AsyncFunction("readShiftUnits") { ->
   val c=context()
   val pkg="com.wellbuilt.suite"
   if(c.packageName==pkg) c.getSharedPreferences("suite_shift_units",Context.MODE_PRIVATE).getString("current",null)
   else if(AccountTrust.trusted(c,pkg)) c.contentResolver.call(Uri.parse("content://"+pkg+".wbplatform"),"shiftUnits",null,null)?.getString("value")
   else null
  }

  AsyncFunction("saveShiftUnits") { value:String ->
   context().getSharedPreferences("suite_shift_units",Context.MODE_PRIVATE).edit().putString("current",value).commit()
  }
  Events("connectionChanged","accountChanged")
  OnCreate {
   val m=context().getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
   connectivity=m
   val cb=object:ConnectivityManager.NetworkCallback(){
    private fun changed(){sendEvent("connectionChanged",mapOf("reachable" to reachable()))}
    override fun onAvailable(network:Network){changed()}
    override fun onLost(network:Network){changed()}
    override fun onCapabilitiesChanged(network:Network,caps:NetworkCapabilities){changed()}
   }
   callback=cb;m.registerDefaultNetworkCallback(cb)
   val observer=object:ContentObserver(Handler(Looper.getMainLooper())){override fun onChange(selfChange:Boolean){sendEvent("accountChanged",emptyMap<String,Any>())}}
   accountObserver=observer
   for(pkg in AccountTrust.pins.keys){if(pkg==context().packageName||AccountTrust.trusted(context(),pkg))try{context().contentResolver.registerContentObserver(Uri.parse("content://"+pkg+".wbplatform"),false,observer)}catch(_:Exception){}}

  }
  OnDestroy {accountObserver?.let{context().contentResolver.unregisterContentObserver(it)};accountObserver=null;callback?.let{try{connectivity?.unregisterNetworkCallback(it)}catch(_:Exception){}};callback=null;connectivity=null}
  AsyncFunction("connectionState"){ ->mapOf("reachable" to reachable())}
  AsyncFunction("jsaKeys"){ ->
   val c=context();val keys=mutableSetOf<String>()
   fun add(raw:String?){if(raw!=null){val a=org.json.JSONArray(raw);for(i in 0 until a.length())keys.add(a.getString(i))}}
   add(JsaStore.keys(c))
   for(pkg in AccountTrust.pins.keys){if(pkg==c.packageName||!AccountTrust.trusted(c,pkg))continue
    try{add(c.contentResolver.call(Uri.parse("content://"+pkg+".wbplatform"),"jsaKeys",null,null)?.getString("value"))}catch(_:Exception){}
   };keys.toList().sorted()
  }
  AsyncFunction("jsaRead"){key:String ->
   val c=context();var raw=JsaStore.read(c,key)
   if(raw==null)for(pkg in AccountTrust.pins.keys){if(pkg==c.packageName||!AccountTrust.trusted(c,pkg))continue
    try{raw=c.contentResolver.call(Uri.parse("content://"+pkg+".wbplatform"),"jsaRead",key,null)?.getString("value");if(raw!=null)break}catch(_:Exception){}
   }
   raw
  }
  AsyncFunction("jsaWriteBatch"){raw:String ->JsaStore.writeBatch(context(),raw)}
  AsyncFunction("jsaWrite"){key:String,raw:String ->JsaStore.write(context(),key,raw)}
  AsyncFunction("readAccount"){ ->latest(context())}
  AsyncFunction("publishAccount"){raw:String,expectedGrant:String?->
   mutateAccount(context(),expectedGrant){raw}
  }
  AsyncFunction("revokeAccount"){grantId:String->
   mutateAccount(context(),grantId){current->
    if(current==null)null
    else {val row=JSONObject(current);row.remove("credential");row.put("revoked",true);row.toString()}
   }
  }
 }
}
