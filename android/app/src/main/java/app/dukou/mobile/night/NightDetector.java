package app.dukou.mobile.night;

import android.content.Context;
import app.dukou.mobile.sound.Yamnet;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** Bounded consumer of the phone recorder. Never opens a microphone. */
public final class NightDetector implements AutoCloseable {
    public interface Listener {
        void candidate(long at,String kind,byte[] pcm,String text,String previous,double confidence,boolean concern);
        void unavailable();
    }
    private final Context context;
    private final Listener listener;
    private final ThreadPoolExecutor analysis = new ThreadPoolExecutor(1,1,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(8));
    private final ExecutorService decoding=Executors.newSingleThreadExecutor();
    private final AtomicBoolean decodingNow=new AtomicBoolean();
    private final NightSpeech speech=new NightSpeech();
    private Yamnet model;
    private final ArrayDeque<byte[]> frames=new ArrayDeque<>();
    private final Map<String,Long> reported=new HashMap<>();
    private volatile boolean closed;
    private volatile long generation;
    private long processedGeneration=-1, lastSpeech, utteranceStart, lastWord, previousConcern, lastComfort;
    private String concernKind="";
    private int hop, speechBlocks;
    private boolean failed;
    private long originalStart;
    private String previousWords="";
    private long decodedEnd,mediaUntil,decodedGeneration=-1;
    private final float[] normalized=new float[15600];
    private ByteArrayOutputStream utterance;
    private volatile NightSpeechStream speechStream;
    private boolean streamingUtterance;
    public NightDetector(Context c, Listener listener) {
        context=c.getApplicationContext();this.listener=listener;
        // Prepare on its own worker; first candidate can still queue while the model opens.
        decoding.execute(()->{try{speech.prepare(context);}catch(Exception|LinkageError e){if(!closed)listener.unavailable();}});
    }
    public void offer(byte[] pcm,long end) {
        if(closed)return;
        final long g=generation;
        try { analysis.execute(()->{
            if(closed||generation!=g)return;
            if(processedGeneration!=g){
                cancelSpeech();streamingUtterance=false;
                frames.clear();utterance=null;hop=0;lastSpeech=0;lastWord=0;speechBlocks=0;reported.clear();previousConcern=0;processedGeneration=g;
            }
            try { frame(pcm,end,g); }
            catch(Exception|LinkageError error){if(!failed){failed=true;listener.unavailable();}}
        }); } catch(RejectedExecutionException ignored){generation++;}
    }
    public void reset(){generation++;cancelSpeech();}
    private void cancelSpeech(){NightSpeechStream stream=speechStream;if(stream!=null)stream.cancel();}
    private void frame(byte[] pcm,long end,long g)throws Exception {
        frames.addLast(pcm);while(frames.size()>10)frames.removeFirst();
        if(utterance!=null){
            utterance.write(pcm);
            if(streamingUtterance)speechStream.accept(pcm);
            else startSpeech(g);
        }
        if(frames.size()<5 || ++hop<3)return;
        hop=0;
        if(model==null)try(InputStream stream=context.getAssets().open("yamnet.tflite")){model=Yamnet.read(stream);}
        int skip=frames.size()*6400-31200,index=0,peak=0;
        for(byte[] part:frames){
            int first=Math.min(skip,part.length);skip-=first;
            for(int offset=first;offset<part.length;offset+=2){
                int value=(part[offset]&255)|(part[offset+1]<<8);
                normalized[index++]=value/32768f;peak=Math.max(peak,Math.abs(value));
            }
        }
        // Skip literal digital silence only. Low-level breathing must still reach the classifier.
        if(peak==0 && utterance==null)return;
        boostQuiet(normalized,peak);
        float[] scores=model.predict(normalized);
        if(scores[518]>.30f || scores[132]>.40f) {
            cancelSpeech();streamingUtterance=false;mediaUntil=end+1800;utterance=null;speechBlocks=0;lastWord=0;return;
        }
        if(end<mediaUntil)return;
        String label=label(scores);
        if("speech".equals(label)){
            lastSpeech=end;speechBlocks++;
            if(utterance==null){
                byte[] recent=flatten();utterance=new ByteArrayOutputStream();utterance.write(recent);
                utteranceStart=end-recent.length/32;
                originalStart=end-975;
                startSpeech(g);
            }
        }
        if(utterance!=null && (end-lastSpeech>=1000 || utterance.size()>=368000)) {
            byte[] bytes=utterance.toByteArray();long at=utteranceStart;
            long speechStart=originalStart;
            utterance=null;speechBlocks=0;
            if(streamingUtterance){
                streamingUtterance=false;lastWord=end;
                speechStream.finish(result->{
                    if(closed||generation!=g)return;
                    if(result==null){listener.unavailable();result=new NightSpeechStream.Result("",0);}
                    String prior=g==decodedGeneration && speechStart>decodedEnd && speechStart-decodedEnd<12000?previousWords:"";
                    previousWords=result.confidence()>=.58?result.text():"";decodedEnd=end;decodedGeneration=g;
                    listener.candidate(at,"speech",bytes,result.text(),prior,result.confidence(),false);
                });
            }
            else if(generation==g && !closed)listener.candidate(at,"speech",bytes,"","",0,false);
        }
        if(label==null || "speech".equals(label))return;
        long prior=reported.getOrDefault(label,0L);
        // Consecutive windows, including repeating snore/breath cycles, form one episode.
        reported.put(label,end);
        if(end-prior<6000 || closed || g!=generation)return;
        boolean concerning="cough".equals(label)||"cry".equals(label), comfort=false;
        if(concerning){
            comfort=label.equals(concernKind)&&end-previousConcern<120000&&end-lastComfort>=300000;
            concernKind=label;previousConcern=end;
            if(comfort)lastComfort=end;
        }
        byte[] recent=flatten();
        listener.candidate(end-recent.length/32,label,recent,"","",0,comfort);
    }
    private void startSpeech(long g){
        if(!closed && generation==g && decodingNow.compareAndSet(false,true)){
            speechStream=new NightSpeechStream(decoding,()->speech.open(context),()->decodingNow.set(false));
            streamingUtterance=true;
            // If the previous utterance was still finishing, catch up from this
            // utterance's own PCM once the worker becomes available.
            speechStream.accept(utterance.toByteArray());
        }
    }
    private byte[] flatten() {
        byte[] pcm=new byte[frames.size()*6400];int offset=0;
        for(byte[] part:frames){System.arraycopy(part,0,pcm,offset,part.length);offset+=part.length;}
        return pcm;
    }
    /** Gain applies to the disposable classifier input only. Original recording and ASR stay untouched. */
    public static void boostQuiet(float[] frame,int peak16) {
        if(peak16<=0 || peak16>=2048)return;
        float gain=Math.min(4f,2048f/peak16);
        for(int i=0;i<frame.length;i++)frame[i]*=gain;
    }
    public static String label(float[] scores) {
        if(scores.length!=521 || scores[518]>.30f || scores[132]>.40f)return null;
        String[] names={"speech","cough","snore","breath","cry","rustle"};
        float[] hits={Math.max(Math.max(scores[0],scores[2]),scores[12]),scores[42],scores[38],scores[36],scores[19],Math.max(scores[470],scores[481])};
        float[] floors={.20f,.22f,.23f,.22f,.26f,.25f};
        int best=-1;
        for(int i=0;i<hits.length;i++)if(hits[i]>=floors[i]&&(best<0||hits[i]>hits[best]))best=i;
        if(best>=0)return names[best];
        // Distinct environmental events may be retained without assigning a human cause.
        float noise=Math.max(scores[468],scores[47]);
        return noise>.45f?"unknown":null;
    }
    @Override public synchronized void close() {
        if(closed)return;
        closed=true;generation++;cancelSpeech();analysis.getQueue().clear();
        // Finish the capture worker before closing ASR: an in-flight classifier
        // may still be handing its last chunk to the decoding worker.
        analysis.execute(()->{cancelSpeech();if(model!=null)model.close();decoding.execute(speech::close);decoding.shutdown();});
        analysis.shutdown();
    }
}
