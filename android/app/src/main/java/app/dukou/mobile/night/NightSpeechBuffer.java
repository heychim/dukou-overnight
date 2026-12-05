package app.dukou.mobile.night;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

/** Hold possible addressing fragments briefly, before making a durable sleeping-sound candidate. */
public final class NightSpeechBuffer {
    public record Candidate(long at, byte[] pcm, String text, long receivedAt) {}
    private final ArrayDeque<Candidate> waiting=new ArrayDeque<>();
    public synchronized void add(long at,byte[] pcm,String text,long receivedAt){
        // At most three 12-second snippets. A discarded overflow is never invented as sleep speech.
        if(waiting.size()==3)waiting.removeFirst();
        waiting.addLast(new Candidate(at,pcm,text,receivedAt));
    }
    public synchronized List<Candidate> ready(long now){
        List<Candidate> result=new ArrayList<>();
        while(!waiting.isEmpty() && now-waiting.peekFirst().receivedAt()>=12000)result.add(waiting.removeFirst());
        return result;
    }
    public synchronized List<Candidate> finish(){
        List<Candidate> result=new ArrayList<>(waiting);waiting.clear();return result;
    }
    public synchronized void clear(){waiting.clear();}
}
