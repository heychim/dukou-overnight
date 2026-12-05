package app.dukou.mobile.night;

import android.content.Context;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;
import org.vosk.LibVosk;
import org.vosk.LogLevel;

import java.io.*;
import java.nio.file.*;
import java.util.zip.*;

/** The decoder receives exactly the recorder's 16 kHz PCM and owns no microphone or network. */
final class NightSpeech implements AutoCloseable {
    private static final String MODEL = "vosk-model-small-cn-0.22";
    private Model model;

    void prepare(Context context) throws IOException {
        if (model != null) return;
        File dir = new File(context.getNoBackupFilesDir(), MODEL);
        synchronized (NightSpeech.class) {
            File ready = new File(dir, ".ready");
            if (!ready.exists()) {
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("model_storage");
                try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(context.getAssets().open(MODEL + ".zip")))) {
                    byte[] part = new byte[32768];
                    ZipEntry entry;
                    while ((entry = zip.getNextEntry()) != null) {
                        if (!entry.getName().startsWith(MODEL + "/")) throw new IOException("model_archive");
                        if (entry.isDirectory()) continue;
                        File target = new File(dir, entry.getName().substring(MODEL.length()+1));
                        if (!target.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) throw new IOException("model_archive");
                        Files.createDirectories(target.toPath().getParent());
                        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(target))) {
                            int count;
                            while ((count = zip.read(part)) != -1) out.write(part, 0, count);
                        }
                    }
                }
                if (!ready.createNewFile() && !ready.exists()) throw new IOException("model_storage");
            }
        }
        LibVosk.setLogLevel(LogLevel.WARNINGS);
        model = new Model(dir.getAbsolutePath());
    }

    private static void collect(String json,StringBuilder text,double[] evidence)throws Exception{
        JSONObject result=new JSONObject(json);
        text.append(result.optString("text"));
        org.json.JSONArray words=result.optJSONArray("result");
        for(int i=0;words!=null&&i<words.length();i++){
            JSONObject word=words.getJSONObject(i);
            evidence[0]+=word.optDouble("conf",0);evidence[1]++;
        }
    }
    NightSpeechStream.Decoder open(Context context) throws Exception {
        prepare(context);
        Recognizer decoder = new Recognizer(model, 16000f);
        try{decoder.setWords(true);}catch(Exception|LinkageError error){decoder.close();throw error;}
        return new NightSpeechStream.Decoder(){
            final StringBuilder text=new StringBuilder();
            final double[] evidence={0,0};
            public void accept(byte[] pcm)throws Exception{
                for(int i=0;i<pcm.length;i+=6400){
                    byte[] chunk=java.util.Arrays.copyOfRange(pcm,i,Math.min(i+6400,pcm.length));
                    if(decoder.acceptWaveForm(chunk,chunk.length))collect(decoder.getResult(),text,evidence);
                }
            }
            public NightSpeechStream.Result finish()throws Exception{
                collect(decoder.getFinalResult(),text,evidence);
                return new NightSpeechStream.Result(text.toString().replace(" ","").trim(),evidence[1]==0?0:evidence[0]/evidence[1]);
            }
            public void close(){decoder.close();}
        };
    }

    @Override public void close() {
        if (model != null) model.close();
        model = null;
    }
}
