package app.dukou.mobile.night;

import static org.junit.Assert.*;
import java.nio.*;
import org.junit.Test;

public class NightIntentTest {
    @Test public void aNameIsOptionalAndAnExactClearCallIsAddressed(){
        assertTrue(NightIntent.addressed("我想喝水","机","",.9));
        assertTrue(NightIntent.addressed("你还在吗","","",.8));
        assertTrue(NightIntent.addressed("在不在","另一称呼","另一称呼",.86));
        assertFalse(NightIntent.addressed("机，红苹果","机","",.9));
        assertTrue(NightIntent.addressed("机","机","",.9));
        assertFalse(NightIntent.addressed("机","机","",.6));
        assertTrue(NightIntent.addressed("另一称呼！","另一称呼","",.9));
        assertFalse(NightIntent.addressed("路过一辆车","机","红色苹果",.93));
        assertFalse(NightIntent.addressed("你还在吗","机","",.21));
    }
    @Test public void addressedFragmentsAreDiscardedBeforeCandidatePersistence(){
        NightSpeechBuffer b=new NightSpeechBuffer();byte[] pcm={1,2};
        b.add(10,pcm,"第一段",1000);b.add(20,pcm,"后半句",5000);
        assertTrue(b.ready(12999).isEmpty());
        b.clear();assertTrue(b.ready(20000).isEmpty());
        b.add(30,pcm,null,21000);
        assertEquals(1,b.ready(33000).size());assertTrue(b.ready(34000).isEmpty());
        for(int i=0;i<8;i++)b.add(i,pcm,"",40000);
        assertEquals(3,b.finish().size());assertTrue(b.finish().isEmpty());
    }
    @Test public void classifierGainIsBoundedAndLeavesRawAudioUntouched(){
        short[] raw={-100,100};float[] normalized={raw[0]/32768f,raw[1]/32768f};
        NightDetector.boostQuiet(normalized,100);
        assertEquals(-400/32768f,normalized[0],0);assertEquals(100,raw[1]);
        float[] near={1024/32768f};NightDetector.boostQuiet(near,1024);
        assertEquals(2048/32768f,near[0],0);
        float[] high={.2f};NightDetector.boostQuiet(high,6554);assertEquals(.2f,high[0],0);
        float[] zero={0f};NightDetector.boostQuiet(zero,0);assertEquals(0f,zero[0],0);
    }
    @Test public void reportedSourcesAndClipShareTheSameSamples(){
        float[] scores=new float[521];scores[38]=.77f;
        assertEquals("snore",NightDetector.label(scores));
        scores[518]=.55f;assertNull(NightDetector.label(scores));
        assertNull(NightDetector.label(new float[521]));
        byte[] pcm={2,1,4,3};byte[] wav=NightJournal.wav(pcm);
        ByteBuffer b=ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN);
        assertEquals(16000,b.getInt(24));assertEquals(4,b.getInt(40));
        assertArrayEquals(pcm,java.util.Arrays.copyOfRange(wav,44,wav.length));
    }
}
