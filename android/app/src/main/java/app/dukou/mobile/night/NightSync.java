package app.dukou.mobile.night;

import android.content.Context;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;

public final class NightSync {
    private NightSync(){}
    public static String origin(String base) throws IOException {
        URL u=new URL(base);
        if(!"https".equals(u.getProtocol()) || u.getHost().isEmpty() || u.getUserInfo()!=null || u.getQuery()!=null || u.getRef()!=null)
            throw new IOException("night_gateway");
        return base.replaceAll("/+$","");
    }
    private static JSONObject post(String base,String path,String token,byte[] bytes,String type)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(origin(base)+path).openConnection();
        try{
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(6000);c.setReadTimeout(10000);
            c.setRequestMethod("POST");c.setRequestProperty("Authorization","Bearer "+token);
            c.setRequestProperty("Content-Type",type);c.setDoOutput(true);c.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            if(status<200||status>=300)throw new HttpFailure(status);
            try(InputStream in=c.getInputStream();ByteArrayOutputStream buf=new ByteArrayOutputStream()){
                byte[] part=new byte[4096];int n;
                while((n=in.read(part))!=-1){if(buf.size()+n>512000)throw new IOException();buf.write(part,0,n);}
                return buf.size()==0?new JSONObject():new JSONObject(buf.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
    private static final class HttpFailure extends IOException{
        final int status;
        HttpFailure(int status){this.status=status;}
    }
    public static void syncHealth(String base, String token, String body) throws Exception {
        post(base,"/health/sync",token,body.getBytes(StandardCharsets.UTF_8),"application/json");
    }
    public static void sync(Context c,String base,String token,String active)throws Exception{
        Exception last=null;
        for(String id:NightJournal.ids(c)){
            boolean purge=false;
            try(NightJournal j=new NightJournal(c,id)){
                j.expire();
                if(!origin(base).equals(j.origin()))continue;
                if(!id.equals(active))j.recoverInterrupted();
                if(j.expiredAndSynced())purge=true;else syncOne(c,id,j,base,token);
            }catch(Exception error){last=error;}
            if(purge)NightJournal.purgeExpired(c,id);
        }
        if(last!=null)throw last;
    }
    public static void end(String base,String token,String id,String state,String endedAt)throws Exception{
        post(base,"/api/phone/"+id+"/end",token,new JSONObject().put("state",state).put("endedAt",endedAt).toString().getBytes(StandardCharsets.UTF_8),"application/json");
    }
    public static void syncOne(Context c,String id,NightJournal journal,String base,String token)throws Exception {
        String prefix="/api/nights/"+id;
        if(!origin(base).equals(journal.origin()))throw new IOException("night_origin");
        journal.expire();
        JSONObject snapshot;
        do{
            snapshot=journal.snapshot(false);
            JSONObject response=post(base,prefix+"/sync",token,snapshot.toString().getBytes(StandardCharsets.UTF_8),"application/json");
            journal.uploaded(snapshot.getLong("batchEnd"),snapshot.getLong("rangeThrough"));
            JSONArray deleted=response.optJSONArray("deletions");
            for(int i=0;deleted!=null && i<deleted.length();i++){
                String clip=deleted.getJSONObject(i).optString("clipId");
                if(NightJournal.valid(clip) && NightJournal.deleteClip(c,id,clip))
                    post(base,prefix+"/clips/"+clip+"/unavailable",token,"{}".getBytes(StandardCharsets.UTF_8),"application/json");
            }
            deliver(c,id,prefix,base,token,response.optJSONArray("requests"));
        }while(snapshot.optBoolean("more"));
        if(journal.pendingEnd()) {
            try {
                end(base,token,id,journal.endState(),snapshot.optString("endedAt"));
                journal.endAcknowledged();
            } catch(HttpFailure e){if(e.status==404)journal.endAcknowledged();else throw e;}
        }
    }
    public static void requested(Context c,String base,String token,JSONObject request)throws Exception{
        String id=request.optString("callId"),clip=request.optString("clipId");
        if(NightJournal.valid(clip) && NightJournal.matchesOrigin(c,id,base))
            deliver(c,id,"/api/nights/"+id,base,token,new JSONArray().put(request));
    }
    private static void deliver(Context c,String id,String prefix,String base,String token,JSONArray requests)throws Exception{
        for(int i=0;requests!=null && i<requests.length();i++){
            String clip=requests.getJSONObject(i).getString("clipId");
            if(!NightJournal.valid(clip))continue;
            String where=prefix+"/clips/"+clip;
            byte[] audio;
            try{audio=NightJournal.readClip(c,id,clip);}
            catch(FileNotFoundException absent){
                post(base,where+"/unavailable",token,"{}".getBytes(StandardCharsets.UTF_8),"application/json");continue;
            }
            post(base,where+"/audio",token,audio,"audio/wav");
        }
    }
}
