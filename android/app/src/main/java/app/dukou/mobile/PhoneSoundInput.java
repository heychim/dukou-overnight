package app.dukou.mobile;

import org.json.JSONArray;

/** Optional consumer of the existing mic. The capture clock includes muted chunks. */
interface PhoneSoundInput {
    void captureState(boolean enabled);
    void offer(byte[] pcm, long firstSample);
    void committed(JSONArray words);
    String header(long uploadedMs);
    boolean unavailable();
    void close();
}
