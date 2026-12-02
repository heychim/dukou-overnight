package app.dukou.mobile.night;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import org.json.*;
import java.io.*;
import java.nio.*;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;

/** Private device authority for listening intervals and unsent seven-day candidate files. */
public final class NightJournal implements AutoCloseable {
    static final long WEEK = 7L*24*3600*1000;
    static final int CLIPS_PER_NIGHT = 30;
    private final SQLiteDatabase db;
    private final File folder;
    private final String id;

    static File root(Context context) { return new File(context.getNoBackupFilesDir(), "overnight"); }
    static boolean valid(String id) { return id != null && id.matches("[a-zA-Z0-9_-]{1,100}"); }
    public NightJournal(Context context, String id) {
        if (!valid(id)) throw new IllegalArgumentException("night_id");
        this.id = id;
        File root = root(context);
        folder = new File(root, id);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IllegalStateException("night_storage");
        db = SQLiteDatabase.openOrCreateDatabase(new File(folder, "journal.db"), null);
        db.execSQL("CREATE TABLE IF NOT EXISTS night (origin TEXT, win TEXT, start INTEGER, last INTEGER, ended INTEGER, endAck INTEGER DEFAULT 0, deliberate INTEGER DEFAULT 0, uploaded INTEGER DEFAULT 0, uploadedUntil INTEGER DEFAULT 0)");
        db.execSQL("CREATE TABLE IF NOT EXISTS spans (start INTEGER PRIMARY KEY, stop INTEGER NOT NULL)");
        db.execSQL("CREATE TABLE IF NOT EXISTS events (num INTEGER PRIMARY KEY, id TEXT UNIQUE, at INTEGER, kind TEXT, clip TEXT, duration INTEGER, text TEXT)");
    }
    public void start(String origin, String window, long start) {
        synchronized (NightJournal.class) {
            db.execSQL("INSERT INTO night(origin,win,start,last) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM night)", new Object[]{origin,window,start,start});
        }
    }
    public synchronized void cover(long from, long to) {
        if (to <= from) return;
        db.beginTransaction();
        try {
            db.execSQL("INSERT OR REPLACE INTO spans VALUES(?,?)", new Object[]{from,to});
            db.execSQL("UPDATE night SET last=MAX(last,?)", new Object[]{to});
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }
    public synchronized void finish(long at,boolean deliberate) {
        db.execSQL("UPDATE night SET ended=COALESCE(ended,?),last=MAX(last,?),deliberate=?", new Object[]{at,at,deliberate?1:0});
    }
    public synchronized void recoverInterrupted() {
        db.execSQL("UPDATE night SET ended=last WHERE ended IS NULL");
    }
    public String origin() { return field("origin"); }
    private String field(String column) {
        try(Cursor c=db.rawQuery("SELECT "+column+" FROM night",null)){return c.moveToFirst()?c.getString(0):null;}
    }
    public synchronized void endAcknowledged() { db.execSQL("UPDATE night SET endAck=1"); }
    public String endState(){return "1".equals(field("deliberate"))?"ended":"interrupted";}
    public boolean pendingEnd() { return field("ended")!=null && "0".equals(field("endAck")); }
    public static byte[] wav(byte[] pcm) {
        ByteBuffer b=ByteBuffer.allocate(44+pcm.length).order(ByteOrder.LITTLE_ENDIAN);
        b.putInt(0x46464952).putInt(36+pcm.length).putInt(0x45564157).putInt(0x20746d66)
            .putInt(16).putShort((short)1).putShort((short)1).putInt(16000).putInt(32000)
            .putShort((short)2).putShort((short)16).putInt(0x61746164).putInt(pcm.length).put(pcm);
        return b.array();
    }
    public synchronized void add(long at,String kind,byte[] pcm,String text) {
        String event=UUID.randomUUID().toString(),clip=null;
        if(pcm!=null && pcm.length>0 && pcm.length<=384000 && folder.getUsableSpace()>8*1024*1024L) {
            try(Cursor c=db.rawQuery("SELECT COUNT(*) FROM events WHERE clip IS NOT NULL",null)){
                c.moveToFirst();
                if(c.getInt(0)<CLIPS_PER_NIGHT) {
                    File target=new File(folder,event+".wav");
                    try {
                        Files.write(target.toPath(),wav(pcm),StandardOpenOption.CREATE_NEW);
                        clip=event;
                    } catch(IOException ignored) { target.delete(); }
                }
            }
        }
        try { db.execSQL("INSERT INTO events(id,at,kind,clip,duration,text) VALUES(?,?,?,?,?,?)",new Object[]{event,at,kind,clip,pcm==null?0:pcm.length/32,text}); }
        catch(RuntimeException error){if(clip!=null)new File(folder,clip+".wav").delete();throw error;}
    }
    public static byte[] readClip(Context context,String id,String clip)throws IOException {
        if(!valid(id)||!valid(clip))throw new IOException("night_missing");
        File file=new File(new File(root(context),id),clip+".wav");
        if(!file.isFile()||file.length()>384044||System.currentTimeMillis()-file.lastModified()>WEEK)throw new FileNotFoundException();
        return Files.readAllBytes(file.toPath());
    }
    public static boolean matchesOrigin(Context c,String id,String base)throws IOException {
        if(!valid(id)||!new File(new File(root(c),id),"journal.db").isFile())return false;
        try(NightJournal j=new NightJournal(c,id)){return NightSync.origin(base).equals(j.origin());}
    }
    public static boolean deleteClip(Context context,String id,String clip) {
        if(!valid(id)||!valid(clip))return false;
        File file=new File(new File(root(context),id),clip+".wav");
        return !file.exists()||file.delete();
    }
    public void expire() {
        File[] files=folder.listFiles((dir,name)->name.endsWith(".wav"));
        if(files!=null)for(File file:files)if(System.currentTimeMillis()-file.lastModified()>WEEK)file.delete();
    }
    static String iso(long t){return Instant.ofEpochMilli(t).toString();}
    private static JSONObject span(long start,long end)throws JSONException{
        return new JSONObject().put("start",iso(start)).put("end",iso(end));
    }
    public synchronized JSONObject snapshot(boolean summary) throws JSONException {
        JSONObject out=new JSONObject(),counts=new JSONObject();
        long start=0,until=0,cursor=0,sentAt=0;
        try(Cursor c=db.rawQuery("SELECT win,start,last,ended,uploaded,uploadedUntil FROM night",null)){
            if(c.moveToFirst()){
                out.put("window",c.getString(0));
                start=c.getLong(1);until=c.getLong(2);cursor=summary?0:c.getLong(4);sentAt=summary?0:c.getLong(5);
                out.put("startedAt",iso(start));
                if(summary && c.isNull(3))until=Math.max(until,System.currentTimeMillis());
                if(!c.isNull(3))out.put("endedAt",iso(c.getLong(3)));
            }
        }
        JSONArray spans=new JSONArray(),gaps=new JSONArray(),events=new JSONArray();
        long last=start,total=0,rangeThrough=sentAt;
        try(Cursor c=db.rawQuery("SELECT start,stop FROM spans ORDER BY start",null)){
            while(c.moveToNext()) {
                long from=c.getLong(0),to=c.getLong(1);
                if(!summary && spans.length()+gaps.length()>=200)break;
                if(from>Math.max(last,sentAt))gaps.put(span(Math.max(last,sentAt),from));
                if(to>sentAt)spans.put(span(Math.max(from,sentAt),to));
                total+=Math.max(0,to-Math.max(last,from));last=Math.max(last,to);
                rangeThrough=Math.max(rangeThrough,to);
            }
        }
        if((summary||spans.length()+gaps.length()<200) && until>Math.max(last,sentAt)){gaps.put(span(Math.max(last,sentAt),until));rangeThrough=Math.max(rangeThrough,until);}
        long through=0;
        try(Cursor c=db.rawQuery("SELECT kind,count(*),max(num) FROM events GROUP BY kind",null)){
            while(c.moveToNext()){counts.put(c.getString(0),c.getInt(1));through=Math.max(through,c.getLong(2));}
        }
        // Restore chronological order after selecting a bounded tail for the model.
        String sql="SELECT id,at,kind,clip,duration,text,num FROM events";
        sql+=summary?" WHERE num>? AND num>? ORDER BY num":" WHERE num>? ORDER BY num LIMIT 96";
        try(Cursor c=db.rawQuery(sql,summary?new String[]{Long.toString(cursor),Long.toString(through-16)}:new String[]{Long.toString(cursor)})){
            while(c.moveToNext()){
                JSONObject ev=new JSONObject().put("id",c.getString(0)).put("at",iso(c.getLong(1))).put("kind",c.getString(2)).put("uncertain",true);
                ev.put("seq",c.getLong(6));
                if(!c.isNull(3))ev.put("clipId",c.getString(3)).put("durationMs",c.getInt(4));
                if(!c.isNull(5))ev.put("transcript",c.getString(5));
                events.put(ev);
            }
        }
        if(!summary)out.put("batchEnd",events.length()==0?cursor:events.getJSONObject(events.length()-1).getLong("seq"))
            .put("rangeThrough",rangeThrough).put("more",events.length()==96 || spans.length()+gaps.length()>=200);
        if(summary){
            out.remove("window");out.remove("startedAt");out.remove("endedAt");
            out.put("coveredMs",total).put("through",through).put("gapCount",gaps.length()).put("coverageCount",spans.length()).put("totalGapMs",Math.max(0,until-start-total));
            spans=tail(spans,12);gaps=tail(gaps,12);
        }
        return out.put("counts",counts).put("coverage",spans).put("gaps",gaps).put("events",events);
    }
    public void uploaded(long event,long until){db.execSQL("UPDATE night SET uploaded=MAX(uploaded,?),uploadedUntil=MAX(uploadedUntil,?)",new Object[]{event,until});}
    public boolean expiredAndSynced(){
        String stopped=field("ended");if(stopped==null||System.currentTimeMillis()-Long.parseLong(stopped)<WEEK||pendingEnd())return false;
        try(Cursor c=db.rawQuery("SELECT 1 FROM night WHERE uploaded>=COALESCE((SELECT MAX(num) FROM events),0) AND uploadedUntil>=ended",null)){return c.moveToFirst();}
    }
    public static void purgeExpired(Context c,String id) {
        if(!valid(id))return;
        File dir=new File(root(c),id);
        // Only app-created candidates and the acknowledged journal; model assets and durable destinations live elsewhere.
        File[] files=dir.listFiles((d,name)->name.endsWith(".wav")||name.equals("journal.db")||name.equals("journal.db-journal")||name.equals("journal.db-shm")||name.equals("journal.db-wal"));
        if(files!=null)for(File f:files)f.delete();
        dir.delete();
    }
    private static JSONArray tail(JSONArray list,int n)throws JSONException{
        JSONArray out=new JSONArray();for(int i=Math.max(0,list.length()-n);i<list.length();i++)out.put(list.get(i));return out;
    }
    public static List<String> ids(Context c) {
        String[] ids=root(c).list((d,name)->valid(name)&&new File(new File(d,name),"journal.db").isFile());
        return ids==null?Collections.emptyList():Arrays.asList(ids);
    }
    @Override public synchronized void close(){db.close();}
}
