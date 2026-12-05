package app.dukou.mobile;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.media.*;
import android.os.*;
import android.util.Base64;
import androidx.core.app.NotificationCompat;
import com.getcapacitor.PluginCall;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;

/** Owns audio and authenticated transport while WebView is paused. Never records a full call. */
public final class PhoneForegroundService extends Service {
    static volatile PhoneForegroundService current;
    private static final int NOTICE=1473;
    private final ExecutorService events=Executors.newSingleThreadExecutor(), controls=Executors.newSingleThreadExecutor(), capture=Executors.newSingleThreadExecutor(),upload=Executors.newSingleThreadExecutor();
    private record Chunk(byte[] pcm,int epoch,boolean clean){}
    private final ArrayBlockingQueue<Chunk> captured=new ArrayBlockingQueue<>(5);
    private volatile NightPhone night;
    private boolean serverEnded;
    private String assistantName="";
    private volatile ScheduledFuture<?> playbackCheck;
    private volatile boolean nightFocusLost;
    private volatile long echoUntil;
    private boolean deliberateEnd;
    private static final class GatewayFailure extends IOException {
        final int status;
        GatewayFailure(int status){this.status=status;}
    }
    private volatile JSONObject lastState;
    private final ScheduledExecutorService playback=Executors.newSingleThreadScheduledExecutor();
    private final ExecutorService receipts=Executors.newSingleThreadExecutor();
    private volatile boolean closed=false,muted=false,recording=false,ending=false;
    private String id,base,token;
    private volatile HttpURLConnection streamConnection;
    private AudioManager manager;private AudioFocusRequest focus;private int previousMode;private boolean previousSpeaker;
    private volatile PhoneRecorder ownedRecorder;
    private volatile PhoneSoundInput sounds;
    private volatile boolean remoteAudio;
    private boolean soundFailureReported;
    private AudioTrack track;private boolean paused=false;
    private final PhonePlaybackQueue output=new PhonePlaybackQueue();
    private PowerManager.WakeLock wakeLock;
    @Override public IBinder onBind(Intent intent){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent!=null&&"hangup".equals(intent.getAction())){finishCall("ended",null);return START_NOT_STICKY;}
        if(intent==null){stopSelf();return START_NOT_STICKY;}
        if(id!=null){if(!id.equals(intent.getStringExtra("id")))fail();else if(lastState!=null)emit(lastState);return START_NOT_STICKY;}
        id=intent.getStringExtra("id");base=intent.getStringExtra("base");token=intent.getStringExtra("token");current=this;
        assistantName=intent.getStringExtra("assistantName");
        try{
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel("phone_calls","通话",NotificationManager.IMPORTANCE_LOW));
            Intent open=getPackageManager().getLaunchIntentForPackage(getPackageName());
            PendingIntent content=open==null?null:PendingIntent.getActivity(this,NOTICE,open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            PendingIntent end=PendingIntent.getService(this,NOTICE,new Intent(this,PhoneForegroundService.class).setAction("hangup"),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            Notification notice=new NotificationCompat.Builder(this,"phone_calls").setSmallIcon(android.R.drawable.sym_action_call).setContentTitle("通话中").setContentText("点按返回应用").setContentIntent(content).setOngoing(true).setCategory(NotificationCompat.CATEGORY_CALL).addAction(android.R.drawable.ic_menu_close_clear_cancel,"挂断",end).build();
            if(Build.VERSION.SDK_INT>=29)startForeground(NOTICE,notice,ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE|ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);else startForeground(NOTICE,notice);
            manager=getSystemService(AudioManager.class);previousMode=manager.getMode();previousSpeaker=manager.isSpeakerphoneOn();
            focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()).setOnAudioFocusChangeListener(change->{if(change<0){
                if(night==null)finishCall("ended",null);
                else if(change==AudioManager.AUDIOFOCUS_LOSS)fail();
                else {nightFocusLost=true;night.lost();dropNightStream();}
            } else if(change==AudioManager.AUDIOFOCUS_GAIN){nightFocusLost=false;}}).build();
            if(manager.requestAudioFocus(focus)!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED)throw new IllegalStateException();
            manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            wakeLock=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"dukou:phone");wakeLock.acquire();
            playbackCheck=playback.scheduleAtFixedRate(this::checkPlayback,40,40,TimeUnit.MILLISECONDS);
            events.execute(this::listen);
        }catch(Exception e){fail();}
        return START_NOT_STICKY;
    }
    private HttpURLConnection connection(String path) throws Exception {
        HttpURLConnection c=(HttpURLConnection)new URL(base.replaceAll("/+$","")+"/api/phone/"+id+path).openConnection();c.setInstanceFollowRedirects(false);c.setConnectTimeout(10000);c.setReadTimeout(15000);c.setRequestProperty("Authorization","Bearer "+token);return c;
    }
    private JSONObject post(String path,JSONObject data) throws Exception {return postBytes(path,data.toString().getBytes(StandardCharsets.UTF_8),"application/json");}
    private JSONObject postBytes(String path,byte[] bytes,String type) throws Exception {return postBytes(path,bytes,type,null);}
    private JSONObject postBytes(String path,byte[] bytes,String type,String soundHeader) throws Exception {
        if(closed)throw new IOException();HttpURLConnection c=connection(path);
        try{if(soundHeader!=null)c.setRequestProperty("X-Phone-Sounds",soundHeader);c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("Content-Type",type);c.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=c.getOutputStream()){out.write(bytes);}int status=c.getResponseCode();if(status!=200)throw new GatewayFailure(status);try(InputStream in=c.getInputStream()){ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] part=new byte[4096];int n;while((n=in.read(part))!=-1){if(out.size()+n>2000000)throw new IOException();out.write(part,0,n);}return new JSONObject(out.toString("UTF-8"));}}
        finally{c.disconnect();}
    }
    private void emit(JSONObject event){try{event.put("callId",id);AndroidPhonePlugin.emit(event);}catch(JSONException ignored){}}
    private void listen(){
        long retryDelay=800;
        while(!closed&&!ending){
            HttpURLConnection connection=null;
            try{
                NightPhone n=night;if(n!=null)n.waitStream();
                if(closed||ending)return;
                connection=connection(PhoneSoundFactory.SUPPORTED?"/events?sound=yamnet":"/events");
                streamConnection=connection;
                connection.setRequestProperty("Accept","text/event-stream");
                int status=connection.getResponseCode();if(status!=200)throw new GatewayFailure(status);
                try(BufferedReader reader=new BufferedReader(new InputStreamReader(connection.getInputStream(),StandardCharsets.UTF_8))){
                    String line;
                    while(!closed && (line=reader.readLine())!=null){
                        if(line.length()>3000000)throw new IOException();
                        if(line.startsWith("data: ")){event(new JSONObject(line.substring(6)));if(night!=null&&!night.watching())retryDelay=800;}
                        n=night;if(n!=null&&!n.wantsStream())break;
                    }
                }
                // EOF can also be a dropped connection. Back off unless quiet watch intentionally detached.
                if(!closed&&!ending && night!=null && night.wantsStream())throw new IOException("phone_stream_closed");
            }catch(Exception failure){
                if(closed||ending)return;
                if(night==null){fail();return;}
                night.lost();
                try{Thread.sleep(retryDelay);retryDelay=Math.min(15000,retryDelay*2);}catch(InterruptedException stopped){return;}
            }finally{if(connection!=null)connection.disconnect();if(streamConnection==connection)streamConnection=null;}
            if(!closed&&!ending && night==null){fail();return;}
            if(!closed&&!ending && night!=null && !night.watching())night.lost();
        }
    }
    JSONObject nightPost(String path,JSONObject data)throws Exception{return post(path,data);}
    JSONObject nightGet()throws Exception{
        HttpURLConnection c=connection("?watch=1");
        try{
            int status=c.getResponseCode();if(status!=200)throw new GatewayFailure(status);
            try(InputStream in=c.getInputStream();ByteArrayOutputStream buf=new ByteArrayOutputStream()){
                byte[] part=new byte[4096];int n;
                while((n=in.read(part))!=-1){if(buf.size()+n>2000000)throw new IOException();buf.write(part,0,n);}
                return new JSONObject(buf.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
    void dropNightStream(){HttpURLConnection c=streamConnection;if(c!=null)c.disconnect();}
    void noticeLost(){fail();}
    void nightEnded(JSONObject call)throws Exception{serverEnded=true;emit(new JSONObject().put("type","state").put("call",call));shutdown();}
    void rememberNight(JSONObject call)throws JSONException{lastState=new JSONObject().put("type","state").put("call",call);}
    JSONObject currentNight(){
        try{return night==null||closed||ending||lastState==null?null:night.view(lastState.getJSONObject("call")).put("muted",muted);}
        catch(JSONException ignored){return null;}
    }
    void emitNightView(){
        JSONObject c=currentNight();if(c!=null)try{emit(new JSONObject().put("type","state").put("call",c));}catch(JSONException ignored){}
    }
    boolean matches(String callId){return id!=null && id.equals(callId) && !ending && !closed;}
    boolean isMuted(){return muted||nightFocusLost;}
    boolean isPlaying(){return remoteAudio||android.os.SystemClock.elapsedRealtime()<echoUntil;}
    void configureNight(String name,String keyword,Boolean comfort){if(name!=null)assistantName=name;if(night!=null)night.configure(name,keyword,comfort);}
    void wakeText(String wakeId,String text,PluginCall result)throws Exception{
        if(night==null)throw new IllegalStateException();
        night.wake(wakeId,text,null,result);
    }
    void nightModeChanged(){
        captured.clear();
        NightPhone n=night;if(n==null||closed)return;
        boolean watch=n.watching();
        if(watch){if(!playback.isShutdown())playback.execute(()->{synchronized(this){if(night!=null&&night.watching())releaseTrack();}});
            ScheduledFuture<?> task=playbackCheck;if(task!=null)task.cancel(false);playbackCheck=null;}
        else if(playbackCheck==null && !playback.isShutdown())playbackCheck=playback.scheduleAtFixedRate(this::checkPlayback,40,40,TimeUnit.MILLISECONDS);
        updateSoundState();
        Intent open=getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent content=open==null?null:PendingIntent.getActivity(this,NOTICE,open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop=PendingIntent.getService(this,NOTICE,new Intent(this,PhoneForegroundService.class).setAction("hangup"),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification notice=new NotificationCompat.Builder(this,"phone_calls").setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle(n.recovering()?"同眠 · 正在恢复通话":watch?"同眠 · 守夜中":"同眠 · 交流中").setContentText(muted?"麦克风已静音":n.recovering()?"等待连接恢复":watch?"手机正在本地监听":"点按返回通话")
            .setContentIntent(content).setOngoing(true).setOnlyAlertOnce(true).addAction(android.R.drawable.ic_menu_close_clear_cancel,"结束同眠",stop).build();
        try{getSystemService(NotificationManager.class).notify(NOTICE,notice);}catch(SecurityException ignored){}
    }
    private void event(JSONObject e) throws Exception {
        String type=e.optString("type");
        if(type.equals("state")){
            lastState=e;
            JSONObject call=e.getJSONObject("call");
            if(night==null || !night.pendingMute())muted=call.optBoolean("muted");
            String state=call.getString("state");
            if(state.equals("active") && call.optJSONObject("overnight")!=null){
                boolean fresh=night==null;
                if(fresh)night=new NightPhone(this,id,base,token,assistantName,call);
                night.apply(call,true);if(fresh)nightModeChanged();emitNightView();
            }else emit(e);
            if(state.equals("active")){
                if(!recording){
                    if(PhoneSoundFactory.SUPPORTED && "bed".equals(call.optString("window_tag"))){
                        if(call.optBoolean("bodySoundEnabled")) sounds=PhoneSoundFactory.create(getAssets(),id);
                        else emit(new JSONObject().put("type","soundUnavailable"));
                    }
                    startRecording();
                }
                updateSoundState();
            }else if(!state.equals("ringing")) {serverEnded=true;shutdown();}
            return;
        }
        if(type.equals("soundCoverage")){if(sounds!=null)sounds.committed(e.optJSONArray("words"));return;}
        if(type.equals("audio"))play(e);
        else if(type.equals("pause")){pauseAndReceipt(false);}
        else if(type.equals("resume")){synchronized(this){if(!ending){paused=false;if(track!=null)track.play();}}}
        else if(type.equals("stop")){pauseAndReceipt(true);final String stopToken=e.getString("token");receipts.execute(()->{try{post("/stopped",new JSONObject().put("token",stopToken));}catch(Exception error){if(!closed)mediaFailure();}});}
        else if(type.equals("interrupt")){synchronized(this){releaseTrack();paused=false;}}
        // Audio content stays native; WebView only receives display events.
        if(!type.equals("audio"))emit(e);
    }
    private void updateSoundState(){PhoneSoundInput input=sounds;if(input!=null)input.captureState(recording&&!isMuted()&&!closed&&!remoteAudio&&(night==null||!night.watching()));}
    private synchronized boolean openRecorder(boolean watch)throws IOException {
        closeRecorder();
        if(closed||ending)throw new IOException();
        ownedRecorder=PhoneRecorder.open(manager,watch);
        return ownedRecorder.clean();
    }
    private synchronized void closeRecorder(){
        PhoneRecorder handle=ownedRecorder;ownedRecorder=null;
        if(handle!=null)handle.close();
    }
    private void startRecording() {
        recording=true;
        capture.execute(()->{
            Boolean sourceWatch=null;long firstSample=0;int mediaEpoch=-1;boolean clean=false,systemSilenced=false;long checkedAt=0;
            try {
                while(!closed&&!ending&&recording){
                    NightPhone n=night;boolean watch=n!=null&&n.watching();
                    if(n!=null&&isMuted()){
                        if(sourceWatch!=null){closeRecorder();sourceWatch=null;n.breakCoverage();}
                        Thread.sleep(100);continue;
                    }
                    if(sourceWatch==null||sourceWatch!=watch){clean=openRecorder(watch);sourceWatch=watch;checkedAt=0;}
                    PhoneRecorder handle=ownedRecorder;
                    if(handle==null)return;
                    AudioRecord input=handle.record;
                    if(input==null)return;
                    byte[] bytes=new byte[6400];int offset=0;
                    while(offset<bytes.length&&!closed&&!ending){int read=input.read(bytes,offset,bytes.length-offset,AudioRecord.READ_BLOCKING);if(read<=0)throw new IOException();offset+=read;}
                    if(closed||ending)return;
                    n=night;
                    if(n!=null){
                        if(Build.VERSION.SDK_INT>=29 && SystemClock.elapsedRealtime()-checkedAt>=1000){
                            AudioRecordingConfiguration config=input.getActiveRecordingConfiguration();
                            systemSilenced=config!=null && config.isClientSilenced();
                            checkedAt=SystemClock.elapsedRealtime();
                        }
                        if(systemSilenced){n.breakCoverage();continue;}
                        if(isMuted()||watch!=n.watching())continue;
                        if(n.epoch()!=mediaEpoch){if(n.epoch()>0)firstSample=0;mediaEpoch=n.epoch();}
                        boolean audible=!isMuted()&&!isPlaying();
                        if(audible)AndroidPhonePlugin.nightMeter(id,bytes);
                        n.audio(bytes,audible,watch);
                        if(watch)continue;
                    }else if(muted)java.util.Arrays.fill(bytes,(byte)0);
                    PhoneSoundInput soundsInput=sounds;
                    if(soundsInput!=null){
                        soundsInput.offer(bytes,firstSample);
                        if(!soundFailureReported && soundsInput.unavailable()){
                            soundFailureReported=true;emit(new JSONObject().put("type","soundUnavailable"));
                        }
                    }
                    firstSample+=bytes.length/2;
                    if(!captured.offer(new Chunk(bytes,n==null?-1:n.epoch(),clean))){
                        if(n==null)throw new IOException();
                        n.lost();dropNightStream();
                    }
                }
            }catch(Exception e){if(!closed&&!ending)fail();}
        });
        upload.execute(()->{
            int sequence=0,previousEpoch=-1;
            while(!closed&&!ending){
                try {
                    Chunk chunk=captured.take();NightPhone n=night;
                    if(n!=null && (!n.uploading()||isMuted()||chunk.epoch()>=0 && chunk.epoch()!=n.epoch()))continue;
                    int epoch=n==null?-1:n.epoch();
                    if(epoch!=previousEpoch && epoch>0)sequence=0;
                    previousEpoch=epoch;
                    PhoneSoundInput soundInput=sounds;
                    String metadata=soundInput==null?null:soundInput.header((sequence+1L)*200);
                    postBytes("/audio?sequence="+sequence+"&clean="+chunk.clean()+(epoch<0?"":"&epoch="+epoch),chunk.pcm(),"application/octet-stream",metadata);
                    sequence++;
                }catch(InterruptedException stop){return;}
                catch(Exception e){
                    if(closed||ending)return;
                    NightPhone n=night;if(n==null){fail();return;}
                    n.lost();dropNightStream();
                }
            }
        });
    }
    private synchronized void play(JSONObject e) throws Exception {
        if(ending||night!=null&&night.watching())return;
        byte[] pcm=Base64.decode(e.getString("pcm"),Base64.NO_WRAP);
        if(e.getDouble("duration")!=pcm.length/32.0)throw new IOException();
        output.add(e.getString("segment"),pcm);
        if(track==null){
            track=new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()).setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(16000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()).setBufferSizeInBytes(6400).setTransferMode(AudioTrack.MODE_STREAM).build();
            if(Build.VERSION.SDK_INT>=31)track.setStartThresholdInFrames(1);
        }
        // Short nonblocking writes are normal. Keep the unwritten suffix in the
        // bounded queue; a small hardware buffer must not delay short replies.
        pumpPlayback();
        remoteAudio=true;updateSoundState();if(!paused)track.play();
    }
    private void pumpPlayback(){output.writeTo((bytes,offset,length)->track.write(bytes,offset,length,AudioTrack.WRITE_NON_BLOCKING));}
    private void reportPlayback(boolean partial){
        for(PhonePlaybackQueue.Receipt receipt:output.heard(Integer.toUnsignedLong(track.getPlaybackHeadPosition()),partial)){
            receipts.execute(()->{try{post("/played",new JSONObject().put("segment",receipt.segment).put("ms",receipt.ms));}catch(Exception error){if(!closed)mediaFailure();}});
        }
        if(remoteAudio){
            if(track.getPlaybackHeadPosition()!=0 && night!=null)night.heardAudio();
            echoUntil=android.os.SystemClock.elapsedRealtime()+650;
        }
        remoteAudio=!output.empty();updateSoundState();
    }
    private synchronized void checkPlayback(){
        if(closed||track==null||paused)return;
        try{if(ending){track.pause();paused=true;return;}
            reportPlayback(false);pumpPlayback();}
        catch(Exception e){fail();}
    }
    private synchronized void pauseAndReceipt(boolean release) throws Exception {
        paused=true;if(track==null)return;track.pause();reportPlayback(true);if(release)releaseTrack();
    }
    private void releaseTrack(){if(track!=null){track.pause();track.flush();track.release();track=null;}output.clear();if(remoteAudio)echoUntil=android.os.SystemClock.elapsedRealtime()+650;remoteAudio=false;updateSoundState();}
    void finishCall(String state,PluginCall call){
        ending=true;deliberateEnd=true;
        if(night!=null){
            // Stop local acquisition and playback synchronously, even without a gateway.
            try {
                JSONObject c=currentEndingState(state);
                if(call!=null)call.resolve(com.getcapacitor.JSObject.fromJSONObject(c));
                emit(new JSONObject().put("type","state").put("call",c));
            }catch(JSONException e){if(call!=null)call.resolve();}
            shutdown();return;
        }
        controls.execute(()->{try{post("/end",new JSONObject().put("state",state));if(call!=null)call.resolve();shutdown();}
            catch(Exception e){if(call!=null)call.reject("通话连接已中断。");fail();}});
    }
    private JSONObject currentEndingState(String state)throws JSONException{
        JSONObject c=lastState==null?new JSONObject().put("id",id):new JSONObject(lastState.getJSONObject("call").toString());
        return c.put("state",state).put("ended_at",java.time.Instant.now().toString());
    }
    void mute(boolean value,PluginCall call){
        if(night!=null){
            muted=value;night.muteChanged();captured.clear();updateSoundState();nightModeChanged();
            emitNightView();call.resolve();
            controls.execute(()->{try{post("/mute",new JSONObject().put("muted",value));if(muted==value)night.muteConfirmed();}catch(Exception ignored){}});
            return;
        }
        controls.execute(()->{try{post("/mute",new JSONObject().put("muted",value));muted=value;updateSoundState();call.resolve();}catch(Exception e){call.reject("无法改变静音状态。");}});
    }
    @SuppressWarnings("deprecation") void speaker(boolean enabled){manager.setSpeakerphoneOn(enabled);}
    private void mediaFailure(){
        NightPhone n=night;
        if(n!=null){n.lost();dropNightStream();}else fail();
    }
    private void fail(){if(closed)return;try{emit(new JSONObject().put("type","error"));}catch(JSONException ignored){}shutdown();}
    private synchronized void shutdown(){
        if(closed)return;closed=true;recording=false;if(sounds!=null)sounds.close();
        if(night!=null){
            try{getSharedPreferences("phone_calls",MODE_PRIVATE).edit().putString("ended_night",id).apply();night.close(serverEnded,deliberateEnd);}
            catch(RuntimeException ignored){ /* Low storage must never prevent releasing the hardware. */ }
        }
        if(current==this)current=null;
        if(streamConnection!=null)streamConnection.disconnect();
        closeRecorder();releaseTrack();
        if(manager!=null){if(focus!=null)manager.abandonAudioFocusRequest(focus);manager.setSpeakerphoneOn(previousSpeaker);manager.setMode(previousMode);}
        if(wakeLock!=null&&wakeLock.isHeld())wakeLock.release();token=null;
        events.shutdownNow();controls.shutdown();capture.shutdownNow();upload.shutdownNow();captured.clear();playback.shutdownNow();receipts.shutdown();stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
    }
    @Override public void onDestroy(){shutdown();super.onDestroy();}
}
