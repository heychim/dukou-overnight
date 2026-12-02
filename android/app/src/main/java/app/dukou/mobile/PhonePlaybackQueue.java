package app.dukou.mobile;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

/** Maps the continuous 16 kHz output clock to receipts for at most three chunks. */
final class PhonePlaybackQueue {
    static final int MAX_CHUNK_BYTES=1920000;
    static final int CAPACITY=3;
    static final class Receipt {
        final String segment; final double ms;
        Receipt(String segment,double ms){this.segment=segment;this.ms=ms;}
    }
    private static final class Part {
        final String id; final long start; final int frames; final byte[] bytes; long reported; int writtenBytes;
        Part(String id,long start,byte[] bytes){this.id=id;this.start=start;this.bytes=bytes;this.frames=bytes.length/2;}
    }
    private final ArrayDeque<Part> parts=new ArrayDeque<>();
    private long written;
    void add(String id,byte[] bytes){
        if(parts.size()>=CAPACITY||bytes.length<2||bytes.length>MAX_CHUNK_BYTES||bytes.length%2!=0)throw new IllegalArgumentException();
        parts.add(new Part(id,written,bytes));written+=bytes.length/2;
    }
    interface Writer { int write(byte[] bytes,int offset,int length); }
    void writeTo(Writer writer){
        for(Part p:parts){
            int remaining=p.bytes.length-p.writtenBytes;if(remaining==0)continue;
            int n=writer.write(p.bytes,p.writtenBytes,remaining);
            if(n<0||n>remaining||n%2!=0)throw new IllegalStateException();
            p.writtenBytes+=n;if(n<remaining)return;
        }
    }
    boolean empty(){return parts.isEmpty();}
    List<Receipt> heard(long head,boolean partial){
        List<Receipt> result=new ArrayList<>();
        while(!parts.isEmpty()){
            Part p=parts.peek();long frames=Math.max(0,Math.min(p.frames,head-p.start));
            if(frames>p.reported&&(partial||frames==p.frames)){result.add(new Receipt(p.id,frames/16.0));p.reported=frames;}
            if(frames<p.frames)break;
            parts.remove();
        }
        return result;
    }
    void clear(){parts.clear();written=0;}
}
