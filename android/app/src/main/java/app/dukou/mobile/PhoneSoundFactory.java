package app.dukou.mobile;

import android.content.res.AssetManager;
import app.dukou.mobile.sound.BodySoundCapture;
import app.dukou.mobile.sound.BodySoundDetector.Candidate;
import app.dukou.mobile.sound.Yamnet;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import org.json.*;

final class PhoneSoundFactory implements PhoneSoundInput {
    static final boolean SUPPORTED = true;
    private final BodySoundCapture capture;
    private final ArrayDeque<Candidate> pending = new ArrayDeque<>();

    private PhoneSoundFactory(AssetManager assets, String id) {
        capture = new BodySoundCapture(id, "bed", () -> {
            try (InputStream input = assets.open("yamnet.tflite")) {
                return Yamnet.read(input);
            } catch (IOException e) { throw new IllegalStateException("sound_model_unavailable", e); }
        });
    }
    static PhoneSoundInput create(AssetManager assets, String id) { return new PhoneSoundFactory(assets, id); }
    public synchronized void captureState(boolean enabled) {
        capture.captureState(true, enabled, false);
        if (!enabled) pending.clear();
    }
    public void offer(byte[] pcm, long firstSample) { capture.offer(pcm, firstSample); }
    public void committed(JSONArray words) {
        for (int i=0; words!=null && i<words.length(); i++) {
            JSONObject w = words.optJSONObject(i);
            if (w!=null) capture.committed(w.optLong("start",-1),w.optLong("end",-1),w.optString("text",null));
        }
    }
    public synchronized String header(long uploadedMs) {
        for (Candidate e : capture.drain()) if (pending.size()<8) pending.addLast(e);
        JSONArray result = new JSONArray();
        while (!pending.isEmpty() && pending.peekFirst().timestamp()<=uploadedMs) {
            Candidate e = pending.removeFirst();
            try {
                result.put(new JSONObject().put("callId",e.callId()).put("windowTag",e.windowTag())
                    .put("eventId",e.eventId()).put("timestamp",e.timestamp()).put("label",e.label().name())
                    .put("score",(double)e.score()).put("source",e.source()).put("continuing",e.continuing()));
            } catch (JSONException ignored) { /* Drop invalid metadata; PCM transport stays available. */ }
        }
        return result.length()==0 ? null : result.toString();
    }
    public boolean unavailable() { return capture.isUnavailable(); }
    public synchronized void close() { pending.clear(); capture.close(); }
}
