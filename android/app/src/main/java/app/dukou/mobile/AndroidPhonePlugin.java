package app.dukou.mobile;

import android.Manifest;
import android.app.*;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import android.content.Intent;
import android.content.Context;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import android.util.Base64;
import app.dukou.mobile.night.*;
import org.json.JSONObject;

@CapacitorPlugin(name="AndroidPhone",permissions={
    @Permission(alias="microphone",strings={Manifest.permission.RECORD_AUDIO}),
    @Permission(alias="nightNotice",strings={Manifest.permission.POST_NOTIFICATIONS})})
public class AndroidPhonePlugin extends Plugin {
    private final ExecutorService nightIO=Executors.newSingleThreadExecutor();
    private static WeakReference<AndroidPhonePlugin> current = new WeakReference<>(null);
    @Override public void load(){current=new WeakReference<>(this);}
    static void emit(org.json.JSONObject event){AndroidPhonePlugin plugin=current.get();if(plugin!=null)try{plugin.notifyListeners("phoneEvent",JSObject.fromJSONObject(event));}catch(org.json.JSONException ignored){}}
    private volatile String meterCall = "";
    private volatile boolean meterPaused;
    @Override protected void handleOnPause(){meterPaused=true;}
    @Override protected void handleOnResume(){meterPaused=false;}
    @PluginMethod public void showNightMeter(PluginCall call){
        String id=call.getString("id", "");
        if(call.getBoolean("visible", false))meterCall=id;
        else if(meterCall.equals(id))meterCall="";
        call.resolve();
    }
    static void nightMeter(String id, byte[] pcm){
        AndroidPhonePlugin plugin=current.get();
        if(plugin==null || plugin.meterPaused || !id.equals(plugin.meterCall))return;
        com.getcapacitor.JSArray levels=new com.getcapacitor.JSArray();
        int samples=pcm.length/2;
        for(int bin=0;bin<48;bin++){
            int start=bin*samples/48, end=(bin+1)*samples/48;
            double energy=0;
            for(int i=start;i<end;i++){
                short value=(short)((pcm[2*i]&255) | (pcm[2*i+1]<<8));
                energy+=(double)value*value;
            }
            levels.put((int)Math.sqrt(energy/(end-start)));
        }
        JSObject event=new JSObject();event.put("id",id);event.put("levels",levels);
        plugin.notifyListeners("nightMeter",event);
    }
    static synchronized void showIncoming(Context context,String id,long expiresAt){
        long remaining=expiresAt-System.currentTimeMillis();
        if(remaining<=0)return;
        if(id==null||!id.matches("[\\w-]{1,100}")||!NotificationManagerCompat.from(context).areNotificationsEnabled())return;
        android.content.SharedPreferences seen=context.getSharedPreferences("phone_calls",Context.MODE_PRIVATE);
        if(id.equals(seen.getString("notified_id","")))return;
        try{
            NotificationManager manager=context.getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel("phone_incoming","来电",NotificationManager.IMPORTANCE_HIGH));
            Intent launch=context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
            PendingIntent open=launch==null?null:PendingIntent.getActivity(context,1474,launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            manager.notify(1474,new NotificationCompat.Builder(context,"phone_incoming").setSmallIcon(android.R.drawable.sym_action_call).setContentTitle("来电").setContentText("点按返回应用接听").setContentIntent(open).setCategory(NotificationCompat.CATEGORY_CALL).setDefaults(NotificationCompat.DEFAULT_SOUND|NotificationCompat.DEFAULT_VIBRATE).setTimeoutAfter(Math.min(45000,remaining)).setAutoCancel(true).build());
            seen.edit().putString("notified_id",id).apply();
        }catch(SecurityException ignored){}
    }
    static void dismissIncoming(Context context){context.getSystemService(NotificationManager.class).cancel(1474);}
    @PluginMethod public void incoming(PluginCall call){showIncoming(getContext(),call.getString("id",""),call.getLong("expiresAt",0L));call.resolve();}
    @PluginMethod public void clearIncoming(PluginCall call){dismissIncoming(getContext());call.resolve();}
    static boolean nightNoticeEnabled(Context context){
        if(!NotificationManagerCompat.from(context).areNotificationsEnabled())return false;
        NotificationChannel channel=context.getSystemService(NotificationManager.class).getNotificationChannel("phone_calls");
        return channel==null || channel.getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    @PluginMethod public void prepareNightNotice(PluginCall call){
        if(android.os.Build.VERSION.SDK_INT>=33 && getPermissionState("nightNotice")!=PermissionState.GRANTED){
            requestPermissionForAlias("nightNotice",call,"nightNoticeResult");return;
        }
        nightNoticeResult(call);
    }
    @PermissionCallback private void nightNoticeResult(PluginCall call){
        if(!nightNoticeEnabled(getContext())){
            call.reject("请在系统设置中允许此应用发送通知，并打开「通话」通知类别，才能从通知栏结束同眠。");return;
        }
        call.resolve();
    }
    @PluginMethod public void start(PluginCall call){
        if(call.getBoolean("attachOnly",false)){
            PhoneForegroundService service=PhoneForegroundService.current;
            JSONObject snapshot=service==null?null:service.currentNight();
            if(snapshot==null||!service.matches(call.getString("id",""))){call.reject("同眠监听已结束。");return;}
            try{emit(new JSONObject().put("type","state").put("callId",snapshot.getString("id")).put("call",snapshot));call.resolve();}
            catch(Exception e){call.reject("同眠状态暂不可用。");}return;
        }
        if(getPermissionState("microphone")!=PermissionState.GRANTED){requestPermissionForAlias("microphone",call,"microphoneResult");return;}
        microphoneResult(call);
    }
    @PermissionCallback private void microphoneResult(PluginCall call){
        if(getPermissionState("microphone")!=PermissionState.GRANTED){call.reject("需要麦克风权限才能通话。");return;}
        String id=call.getString("id",""),base=call.getString("baseUrl",""),token=call.getString("token","");
        if(!id.matches("[\\w-]{1,100}")||!base.startsWith("https://")||token.isEmpty()){call.reject("电话连接配置无效。");return;}
        Intent intent=new Intent(getContext(),PhoneForegroundService.class).putExtra("id",id).putExtra("base",base).putExtra("token",token).putExtra("assistantName",call.getString("assistantName",""));
        try{ContextCompat.startForegroundService(getContext(),intent);call.resolve();}catch(RuntimeException e){call.reject("无法启动通话服务，请回到应用后重试。");}
    }
    @PluginMethod public void currentNight(PluginCall call){
        JSObject out=new JSObject();PhoneForegroundService service=PhoneForegroundService.current;
        JSONObject c=service==null?null:service.currentNight();if(c!=null)out.put("call",c);
        out.put("endedId",getContext().getSharedPreferences("phone_calls",Context.MODE_PRIVATE).getString("ended_night",""));call.resolve(out);
    }
    @PluginMethod public void recentNightEnd(PluginCall call){
        android.content.SharedPreferences prefs=getContext().getSharedPreferences("phone_calls",Context.MODE_PRIVATE);
        JSObject out=new JSObject();
        if(prefs.contains("summary_call") && prefs.getString("summary_origin","").equals(call.getString("baseUrl",""))){
            out.put("id",prefs.getString("summary_call",""));
            out.put("startedAt",prefs.getLong("summary_start",0));
            out.put("endedAt",prefs.getLong("summary_end",0));
        }
        call.resolve(out);
    }
    @PluginMethod public void configureNight(PluginCall call){
        PhoneForegroundService service=PhoneForegroundService.current;
        if(service!=null)service.configureNight(call.getString("assistantName",null),call.getString("keyword",null),call.getBoolean("comfort",null));
        call.resolve();
    }
    @PluginMethod public void wakeText(PluginCall call){
        PhoneForegroundService service=PhoneForegroundService.current;
        String text=call.getString("text","").trim(),request=call.getString("requestId","");
        if(service==null || !service.matches(call.getString("id","")) || text.isEmpty() || text.length()>2000 || !request.matches("[a-zA-Z0-9_-]{1,100}")){
            call.reject("同眠交流暂不可用。");return;
        }
        try{service.wakeText(request,text,call);}catch(Exception e){call.reject("同眠交流暂不可用。");}
    }
    @PluginMethod public void nightClip(PluginCall call){nightIO.execute(()->{
        try{if(!NightJournal.matchesOrigin(getContext(),call.getString("callId",""),call.getString("baseUrl","")))throw new java.io.IOException();
            byte[] wav=NightJournal.readClip(getContext(),call.getString("callId",""),call.getString("clipId",""));
            JSObject result=new JSObject();result.put("audio",Base64.encodeToString(wav,Base64.NO_WRAP));call.resolve(result);}
        catch(Exception e){call.reject("这段拾音已删除或过期。");}
    });}
    @PluginMethod public void deleteNightClip(PluginCall call){nightIO.execute(()->{
        try{if(!NightJournal.matchesOrigin(getContext(),call.getString("callId",""),call.getString("baseUrl","")))throw new java.io.IOException();}
        catch(Exception e){call.reject("拾音来源不可用。");return;}
        if(NightJournal.deleteClip(getContext(),call.getString("callId",""),call.getString("clipId","")))call.resolve();
        else call.reject("暂时无法删除这段拾音。");
    });}
    @PluginMethod public void syncNights(PluginCall call){nightIO.execute(()->{
        try{
            PhoneForegroundService service=PhoneForegroundService.current;
            JSONObject c=service==null?null:service.currentNight();
            NightSync.sync(getContext(),call.getString("baseUrl",""),call.getString("token",""),c==null?"":c.getString("id"));
            call.resolve();
        }catch(Exception e){call.reject("同眠记录稍后重试同步。");}
    });}
    @PluginMethod public void end(PluginCall call){PhoneForegroundService service=PhoneForegroundService.current;if(service==null){call.reject("通话已结束。");return;}service.finishCall(call.getString("state","ended"),call);}
    @PluginMethod public void mute(PluginCall call){PhoneForegroundService service=PhoneForegroundService.current;if(service==null){call.reject("通话已结束。");return;}service.mute(call.getBoolean("muted",false),call);}
    @PluginMethod public void speaker(PluginCall call){PhoneForegroundService service=PhoneForegroundService.current;if(service==null){call.reject("通话已结束。");return;}try{service.speaker(call.getBoolean("enabled",false));call.resolve();}catch(RuntimeException e){call.reject("无法切换音频输出。");}}
}
