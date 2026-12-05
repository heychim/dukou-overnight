package app.dukou.mobile.night;

import org.junit.Test;
import static org.junit.Assert.*;
import java.io.ByteArrayOutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

public class NightSpeechStreamTest {
    private static final class Worker implements Executor {
        final ArrayDeque<Runnable> tasks=new ArrayDeque<>();
        public void execute(Runnable task){tasks.add(task);}
        void drain(){while(!tasks.isEmpty())tasks.remove().run();}
    }
    private static class Decoder implements NightSpeechStream.Decoder {
        final ByteArrayOutputStream heard=new ByteArrayOutputStream();
        int endings,closes;
        public void accept(byte[] bytes)throws Exception{heard.write(bytes);}
        public NightSpeechStream.Result finish(){endings++;return new NightSpeechStream.Result("合成完整短句",.9);}
        public void close(){closes++;}
    }

    @Test public void recognizesDuringCaptureButPublishesOnlyTheFinalWholeUtterance(){
        Worker worker=new Worker();Decoder decoder=new Decoder();AtomicInteger released=new AtomicInteger();
        List<NightSpeechStream.Result> results=new ArrayList<>();
        NightSpeechStream stream=new NightSpeechStream(worker,()->decoder,released::incrementAndGet);
        stream.accept(new byte[]{1,2,3,4});worker.drain();
        assertArrayEquals(new byte[]{1,2,3,4},decoder.heard.toByteArray());
        assertEquals(0,decoder.endings);assertTrue(results.isEmpty());
        stream.accept(new byte[]{5,6});worker.drain();
        assertEquals(6,decoder.heard.size());assertEquals(0,released.get());
        stream.finish(results::add);stream.finish(results::add);worker.drain();
        assertEquals(1,results.size());assertEquals("合成完整短句",results.get(0).text());
        assertArrayEquals(new byte[]{1,2,3,4,5,6},decoder.heard.toByteArray());
        assertEquals(1,decoder.endings);assertEquals(1,decoder.closes);assertEquals(1,released.get());
    }

    @Test public void cancellationBeforeOpeningSkipsColdInitializationAndAllQueuedAudio(){
        Worker worker=new Worker();AtomicInteger opened=new AtomicInteger(),released=new AtomicInteger();
        NightSpeechStream stream=new NightSpeechStream(worker,()->{opened.incrementAndGet();return new Decoder();},released::incrementAndGet);
        stream.accept(new byte[6400]);stream.cancel();stream.finish(result->fail("stale wake"));worker.drain();
        assertEquals(0,opened.get());assertEquals(1,released.get());
    }

    @Test public void resetDiscardsQueuedTailAndCannotLeakTheOldTranscriptIntoANewUtterance(){
        Worker worker=new Worker();Decoder old=new Decoder(),next=new Decoder();AtomicInteger released=new AtomicInteger();
        List<NightSpeechStream.Result> results=new ArrayList<>();
        NightSpeechStream stream=new NightSpeechStream(worker,()->old,released::incrementAndGet);
        stream.accept(new byte[]{1,2});worker.drain();stream.accept(new byte[]{3,4});
        stream.finish(result->fail("old generation"));stream.cancel();worker.drain();
        assertArrayEquals(new byte[]{1,2},old.heard.toByteArray());assertEquals(0,old.endings);assertEquals(1,old.closes);
        NightSpeechStream fresh=new NightSpeechStream(worker,()->next,released::incrementAndGet);
        fresh.accept(new byte[]{5,6});fresh.finish(results::add);worker.drain();
        assertArrayEquals(new byte[]{5,6},next.heard.toByteArray());assertEquals(1,results.size());assertEquals(2,released.get());
    }

    @Test public void decoderFailureReturnsUnavailableInsteadOfAPartialUtteranceAndReleasesTheSlot(){
        Worker worker=new Worker();AtomicInteger released=new AtomicInteger();List<NightSpeechStream.Result> results=new ArrayList<>();
        Decoder decoder=new Decoder(){public void accept(byte[] bytes)throws Exception{throw new Exception("synthetic");}};
        NightSpeechStream stream=new NightSpeechStream(worker,()->decoder,released::incrementAndGet);
        stream.accept(new byte[6400]);stream.accept(new byte[6400]);stream.finish(results::add);worker.drain();
        assertEquals(1,results.size());assertNull(results.get(0));assertEquals(0,decoder.endings);assertEquals(1,decoder.closes);assertEquals(1,released.get());
    }

    @Test public void pendingPcmIsBoundedEvenIfTheWorkerIsSlow(){
        Worker worker=new Worker();AtomicInteger opened=new AtomicInteger(),released=new AtomicInteger();
        NightSpeechStream stream=new NightSpeechStream(worker,()->{opened.incrementAndGet();return new Decoder();},released::incrementAndGet);
        for(int i=0;i<200;i++)stream.accept(new byte[6400]);
        stream.finish(result->fail("overflow must not wake"));
        assertTrue(worker.tasks.size()<=62);worker.drain();assertEquals(0,opened.get());assertEquals(1,released.get());
    }

    @Test public void cancellationDoesNotWaitForAnInFlightNativeDecode()throws Exception{
        ExecutorService worker=Executors.newSingleThreadExecutor();CountDownLatch entered=new CountDownLatch(1),unblock=new CountDownLatch(1),released=new CountDownLatch(1);
        AtomicInteger outputs=new AtomicInteger();
        Decoder decoder=new Decoder(){public void accept(byte[] bytes)throws Exception{entered.countDown();unblock.await();super.accept(bytes);}};
        NightSpeechStream stream=new NightSpeechStream(worker,()->decoder,released::countDown);
        try{
            stream.accept(new byte[]{1,2});assertTrue(entered.await(2,TimeUnit.SECONDS));
            stream.finish(result->outputs.incrementAndGet());stream.cancel(); // Must return before unblock.
            unblock.countDown();assertTrue(released.await(2,TimeUnit.SECONDS));
        }finally{unblock.countDown();worker.shutdown();assertTrue(worker.awaitTermination(2,TimeUnit.SECONDS));}
        assertEquals(0,outputs.get());assertEquals(0,decoder.endings);assertEquals(1,decoder.closes);
    }
}
