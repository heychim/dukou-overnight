package app.dukou.mobile;

import android.content.Context;
import android.os.SystemClock;
import app.dukou.mobile.night.*;
import com.getcapacitor.PluginCall;
import org.json.*;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.*;

/** A night can outlive its media transport. All audio still belongs to PhoneForegroundService. */
final class NightPhone implements NightDetector.Listener {
    private final PhoneForegroundService service;
    private final NightJournal journal;
    private final String id,base,token,windowTag;
    private final long startedAt;
    private final NightDetector detector;
    private final NightSpeechBuffer speechCandidates=new NightSpeechBuffer();
    private final ScheduledExecutorService control=Executors.newSingleThreadScheduledExecutor();
    private final ExecutorService sync=Executors.newSingleThreadExecutor();
    private volatile boolean closed,watch,offline,degraded,resumePosting,missingRecord;
    private boolean recovering,reconnectPosting;
    private volatile String keyword="",assistantName;
    private volatile boolean comfort;
    private volatile int epoch;
    private long spanStart,spanEnd,lastSaved,queuedAt;
    private JSONObject pending;
    private PluginCall typed;
    private boolean syncing;
    private volatile boolean fitMute;
    private long settingsVersion,savedVersion;
    private volatile boolean settingsJob;
    private long playbackStarted, lastRecoveryMs, lastFirstAudioMs;

    NightPhone(PhoneForegroundService s,String id,String base,String token,String assistantName,JSONObject call)throws Exception{
        service=s;this.id=id;this.base=base;this.token=token;this.assistantName=assistantName;this.windowTag=call.getString("window_tag");
        long start=0;
        NightJournal available=null;
        try{
            available=new NightJournal(s,id);
            start=Instant.parse(call.getJSONObject("overnight").getString("startedAt")).toEpochMilli();
            available.start(NightSync.origin(base),call.getString("window_tag"),start);
        }catch(Exception unavailable){
            if(available!=null)available.close();
            available=null;missingRecord=true;
        }
        startedAt=start;
        journal=available;
        try{NightCleanupWorker.schedule(s);}catch(RuntimeException unavailable){missingRecord=true;}
        detector=new NightDetector(s,this);
        control.scheduleWithFixedDelay(this::heartbeat,45,60,TimeUnit.SECONDS);
    }
    boolean watching(){return watch;}
    synchronized boolean recovering(){return recovering;}
    int epoch(){return epoch;}
    boolean uploading(){return !watch&&!closed;}
    synchronized boolean wantsStream(){return !closed && (!watch || pending!=null || recovering);}
    synchronized void configure(String name,String custom,Boolean enabled){
        if(name!=null)assistantName=name;
        if(custom==null && enabled==null)return;
        if(custom!=null)keyword=custom;
        if(enabled!=null){comfort=enabled;if(!enabled)cancelPendingComfort();}
        settingsVersion++;service.emitNightView();
        if(!settingsJob && !closed){
            settingsJob=true;
            control.execute(()->{try{pushSettings();}catch(Exception ignored){}finally{settingsJob=false;}});
        }
    }
    private void pushSettings()throws Exception{
        for(;;){
            final long version;final JSONObject body;
            synchronized(this){
                if(closed || savedVersion==settingsVersion)return;
                version=settingsVersion;body=new JSONObject().put("keyword",keyword).put("comfort",comfort);
            }
            service.nightPost("/overnight",body);
            synchronized(this){savedVersion=version;}
        }
    }
    private synchronized void cancelPendingComfort(){if(pending!=null&&"comfort".equals(pending.optString("kind")))cancelWake();}
    synchronized void apply(JSONObject call,boolean attached)throws Exception{
        if(closed)return;
        JSONObject config=call.getJSONObject("overnight");
        int next=config.optInt("epoch");
        if(next<epoch)return;
        if(settingsVersion==0){keyword=config.optString("keyword","");comfort=config.optBoolean("comfort");}
        epoch=next;
        boolean serverWatch="watch".equals(config.optString("phase"));
        boolean serverRecovery=serverWatch && "connection".equals(config.optString("watchReason"));
        if(!attached && watch && !serverWatch)return; // An offline phone must first reconcile on its new listener.
        if(watch && !serverWatch && pending!=null && !resumePosting){
            // Remote conversation survived the network race. Request an acknowledged fresh watch epoch.
            if(attached){control.execute(()->{try{service.nightPost("/watch",new JSONObject());}catch(Exception e){lost();}});}
            return;
        }
        boolean changed=watch!=serverWatch || recovering!=serverRecovery;
        watch=serverWatch;offline=false;recovering=serverRecovery;
        if(changed){speechCandidates.clear();breakCoverage();detector.reset();service.nightModeChanged();}
        if(attached && recovering && pending==null && !reconnectPosting){
            reconnectPosting=true;
            control.execute(()->{
                try{JSONObject restored=service.nightPost("/reconnect",new JSONObject());synchronized(this){apply(restored,true);service.rememberNight(restored);service.emitNightView();}}
                catch(Exception error){service.dropNightStream();}
                finally{synchronized(this){reconnectPosting=false;notifyAll();}}
            });
        }
        if(attached && watch && pending!=null && !resumePosting)sendPending();
        notifyAll();
    }
    synchronized void lost(){
        if(closed)return;
        if(!offline||!watch){
            if(!watch)recovering=true;
            offline=true;watch=true;speechCandidates.clear();detector.reset();breakCoverage();service.nightModeChanged();service.emitNightView();
        }
        notifyAll();
    }
    synchronized JSONObject view(JSONObject original)throws JSONException{
        JSONObject call=new JSONObject(original.toString());
        JSONObject n=call.optJSONObject("overnight");
        if(n!=null){n.put("comfort",comfort).put("keyword",keyword).put("phase",watch?"watch":"conversation").put("offline",offline).put("soundUnavailable",degraded).put("recordUnavailable",missingRecord).put("epoch",epoch);
            n.put("recovering",recovering);
            if(lastRecoveryMs>0)n.put("recoveryMs",lastRecoveryMs);
            if(lastFirstAudioMs>0)n.put("firstAudioMs",lastFirstAudioMs);
            if(watch)call.put("phase","watch");}
        return call;
    }
    synchronized void waitStream() throws InterruptedException {
        while(!closed&&!wantsStream())wait();
    }
    private void heartbeat(){
        if(closed)return;
        if(!AndroidPhonePlugin.nightNoticeEnabled(service)){service.noticeLost();return;}
        try{pushSettings();if(!watch)return;
            JSONObject call=service.nightGet();
            if(!"active".equals(call.optString("state"))){service.nightEnded(call);return;}
            if(fitMute){service.nightPost("/mute",new JSONObject().put("muted",service.isMuted()));fitMute=false;}
            apply(call,false);
            if("conversation".equals(call.getJSONObject("overnight").optString("phase")) && watch && !recovering)
                apply(service.nightPost("/watch",new JSONObject()),false);
            synchronized(this){
                if(call.optBoolean("morningGreeting") && watch && !recovering && !offline && !closed && pending==null
                        && !service.isMuted() && !service.isPlaying()){
                    queueWake("sleep-report-morning","morning","",null,null);
                }
            }
            service.rememberNight(call);service.emitNightView();
            syncAsync();
        }catch(Exception e){if(watch)lost();}
    }
    synchronized void audio(byte[] pcm,boolean audible,boolean isWatch) {
        if(closed)return;
        if(!audible||recovering){breakCoverage();return;}
        long now=System.currentTimeMillis(),from=now-pcm.length/32;
        if(spanStart==0 || from-spanEnd>650 || now<spanEnd){breakCoverage();spanStart=from;}
        spanEnd=now;
        if(now-lastSaved>=15000){saveCoverage();lastSaved=now;}
        if(watch && isWatch && !recovering && pending==null)detector.offer(pcm,now);
    }
    private void saveCoverage(){
        if(journal==null || spanStart==0 || spanEnd<=spanStart)return;
        try{journal.cover(spanStart,spanEnd);}catch(RuntimeException error){missingRecord=true;}
    }
    synchronized void breakCoverage(){saveCoverage();spanStart=0;spanEnd=0;}
    synchronized void muteChanged(){
        detector.reset();speechCandidates.clear();breakCoverage();fitMute=true;
        if(service.isMuted())cancelWake();
    }
    synchronized void muteConfirmed(){fitMute=false;}
    boolean pendingMute(){return fitMute;}
    @Override public void candidate(long at,String kind,byte[] pcm,String text,String previous,double confidence,boolean concern){
        synchronized(this){
            if(closed||!watch||recovering||service.isMuted()||service.isPlaying())return;
            try{
                if(pending!=null && !morningPending())return;
                if(kind.equals("speech") && NightIntent.addressed(text,keyword.isEmpty()?assistantName:keyword,previous,confidence)){
                    speechCandidates.clear();detector.reset();
                    wake(UUID.randomUUID().toString(),text,null,null);
                    return;
                }
                if(kind.equals("speech")){
                    speechCandidates.add(at,pcm,confidence>=.58?text:null,SystemClock.elapsedRealtime());
                    control.schedule(this::flushSpeechCandidates,12,TimeUnit.SECONDS);
                }else{
                    saveCandidate(at,kind,pcm,text.isEmpty()?null:text);
                    if(concern && comfort && pending==null)wake(UUID.randomUUID().toString(),"",kind,null);
                }
            }catch(Exception e){unavailable();}
        }
    }
    private void saveCandidate(long at,String kind,byte[] pcm,String text){
        if(journal!=null)try{journal.add(at,kind,pcm,text);}catch(RuntimeException failure){missingRecord=true;}
    }
    private synchronized void flushSpeechCandidates(){
        if(closed||!watch||recovering||pending!=null||service.isMuted()){speechCandidates.clear();return;}
        for(NightSpeechBuffer.Candidate c:speechCandidates.ready(SystemClock.elapsedRealtime()))saveCandidate(c.at(),"speech",c.pcm(),c.text());
    }
    @Override public synchronized void unavailable(){
        if(closed||degraded)return;
        degraded=true;service.emitNightView();
    }
    synchronized void wake(String wakeId,String text,String concern,PluginCall typedCall)throws Exception{
        if(concern==null && morningPending()){
            if(resumePosting){
                // Preserve an addressed phrase recognized while the morning media stream is opening.
                control.execute(()->afterMorning(wakeId,text,typedCall));
                return;
            }
            cancelWake();
        }
        queueWake(wakeId,concern==null?"speech":"comfort",text,concern,typedCall);
    }
    private boolean morningPending(){return pending!=null && "morning".equals(pending.optString("kind"));}
    private void afterMorning(String wakeId,String text,PluginCall result){
        try{
            synchronized(this){
                if(closed || service.isMuted())throw new IllegalStateException("wake_unavailable");
                if(watch){
                    if(morningPending())cancelWake();
                    queueWake(wakeId,"speech",text,null,result);
                    return;
                }
            }
            service.nightPost("/text",new JSONObject().put("window",windowTag).put("requestId",wakeId).put("text",text));
            if(result!=null)result.resolve();
        }catch(Exception failure){if(result!=null)result.reject("本次未能恢复交流，请重试。");}
    }
    private synchronized void queueWake(String wakeId,String kind,String text,String concern,PluginCall typedCall)throws Exception{
        if(closed || !watch || service.isMuted() || pending!=null)throw new IllegalStateException("wake_unavailable");
        speechCandidates.clear();detector.reset();
        saveCoverage();
        JSONObject summary;
        try{summary=journal==null||missingRecord?new JSONObject().put("available",false):journal.snapshot(true);}catch(Exception e){summary=new JSONObject().put("available",false);}
        pending=new JSONObject().put("wakeId",wakeId).put("kind",kind).put("summary",summary);
        if("speech".equals(kind))pending.put("text",text);else if(concern!=null)pending.put("concern",concern);
        typed=typedCall;queuedAt=SystemClock.elapsedRealtime();playbackStarted=queuedAt;lastRecoveryMs=0;lastFirstAudioMs=0;notifyAll();
        control.schedule(()->{
            synchronized(this){
                if(pending!=null && wakeId.equals(pending.optString("wakeId")) && !resumePosting)cancelWake();
            }
        },20,TimeUnit.SECONDS);
    }
    private synchronized void cancelWake(){
        if(typed!=null)typed.reject("本次未能恢复交流，请重试。");
        typed=null;pending=null;notifyAll();
    }
    private synchronized void sendPending()throws JSONException{
        if(SystemClock.elapsedRealtime()-queuedAt>20000 || service.isMuted()){cancelWake();return;}
        final JSONObject message=pending;
        if(!message.has("epoch"))message.put("epoch",epoch);
        resumePosting=true;
        control.execute(()->{
            try{
                pushSettings();
                if(fitMute){service.nightPost("/mute",new JSONObject().put("muted",service.isMuted()));fitMute=false;}
                synchronized(this){if(closed||service.isMuted()||pending!=message)return;}
                JSONObject call=service.nightPost("/resume",message);
                synchronized(this){
                    if(closed||pending!=message)return;
                    if(!"conversation".equals(call.getJSONObject("overnight").getString("phase")))throw new IllegalStateException("wake_stale");
                    lastRecoveryMs=SystemClock.elapsedRealtime()-queuedAt;apply(call,true);
                    if(journal!=null)try{journal.add(System.currentTimeMillis(),"conversation",null,null);}catch(RuntimeException error){missingRecord=true;}
                    service.rememberNight(call);service.emitNightView();
                    if(typed!=null)typed.resolve();
                    typed=null;pending=null;syncAsync();
                }
            }catch(Exception e){
                synchronized(this){if(typed!=null || SystemClock.elapsedRealtime()-queuedAt>=20000)cancelWake();}
                service.dropNightStream();
            }finally{synchronized(this){resumePosting=false;notifyAll();}}
        });
    }
    synchronized void heardAudio(){
        if(playbackStarted==0 || watch || closed)return;
        lastFirstAudioMs=SystemClock.elapsedRealtime()-playbackStarted;playbackStarted=0;
        service.emitNightView();
    }
    synchronized void syncAsync(){
        if(closed||syncing||journal==null)return;syncing=true;
        sync.execute(()->{try(NightJournal copy=new NightJournal(service,id)){NightSync.syncOne(service,id,copy,base,token);}
            catch(Exception ignored){}finally{synchronized(this){syncing=false;}}});
    }
    synchronized void close(boolean serverEnded,boolean deliberate){
        if(closed)return;
        if(watch&&!recovering&&pending==null&&!service.isMuted())for(NightSpeechBuffer.Candidate c:speechCandidates.finish())saveCandidate(c.at(),"speech",c.pcm(),c.text());
        speechCandidates.clear();closed=true;cancelWake();
        long endedAt=System.currentTimeMillis();
        if(startedAt>0)service.getSharedPreferences("phone_calls",Context.MODE_PRIVATE).edit()
            .putString("summary_call",id).putString("summary_origin",base)
            .putLong("summary_start",startedAt).putLong("summary_end",endedAt).apply();
        boolean journalClosed=false;
        if(journal!=null)try{breakCoverage();journal.finish(endedAt,deliberate);if(serverEnded)journal.endAcknowledged();journalClosed=true;}
        catch(RuntimeException ignored){ /* Recovery uses the last durable coverage checkpoint. */ }
        finally{journal.close();}
        detector.close();control.shutdownNow();notifyAll();
        final Context context=service.getApplicationContext();
        boolean syncedEnd=journalClosed;
        sync.execute(()->{
            try{
                if(syncedEnd)try(NightJournal copy=new NightJournal(context,id)){NightSync.syncOne(context,id,copy,base,token);return;}
            }catch(Exception ignored){ /* A rejected metadata batch must not keep a remote phone busy. */ }
            if(!serverEnded)try{NightSync.end(base,token,id,deliberate?"ended":"interrupted",Instant.ofEpochMilli(endedAt).toString());}
            catch(Exception ignored){}
        });
        sync.shutdown();
    }
}
