package app.dukou.mobile.night;

import java.util.concurrent.Executor;
import java.util.function.Consumer;

/** One bounded utterance, decoded on the existing worker while capture continues. */
final class NightSpeechStream {
    record Result(String text,double confidence) {}
    interface Decoder extends AutoCloseable {
        void accept(byte[] pcm) throws Exception;
        Result finish() throws Exception;
        void close();
    }
    interface Factory { Decoder open() throws Exception; }
    private final Executor worker;
    private final Runnable released;
    private volatile boolean cancelled;
    private boolean finished,failed;
    private int bytes;
    private Decoder decoder;

    NightSpeechStream(Executor worker,Factory factory,Runnable released) {
        this.worker=worker;this.released=released;
        worker.execute(()->{
            if(cancelled)return;
            try{decoder=factory.open();}catch(Exception|LinkageError error){failed=true;}
        });
    }
    synchronized void accept(byte[] pcm) {
        if(cancelled||finished)return;
        if(pcm.length>384000-bytes){cancel();return;}
        bytes+=pcm.length;
        // The recorder hands out immutable chunks; queue at most one 12-second utterance.
        worker.execute(()->{
            if(cancelled||failed)return;
            try{decoder.accept(pcm);}catch(Exception|LinkageError error){failed=true;}
        });
    }
    synchronized void finish(Consumer<Result> result) {
        if(finished)return;finished=true;
        worker.execute(()->{
            Result value=null;
            try{if(!cancelled&&!failed)value=decoder.finish();}
            catch(Exception|LinkageError error){failed=true;}
            finally{
                try{if(decoder!=null)decoder.close();}
                catch(RuntimeException|LinkageError error){value=null;}
                finally{released.run();}
            }
            // No partial hypotheses authorize a wake. A cancelled generation emits nothing.
            if(!cancelled&&result!=null)result.accept(value);
        });
    }
    synchronized void cancel(){cancelled=true;finish(null);}
}
