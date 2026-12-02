package app.dukou.mobile.sound;

import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.List;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Optional consumer of the STT capture owner's PCM16LE. Owns no microphone, file or connection. */
public final class BodySoundCapture implements AutoCloseable {
    public interface Model extends AutoCloseable {
        float[] predict(float[] samples);
        @Override default void close() {}
    }
    public interface Loader { Model open(); }
    private static final int WINDOW = 15600, STEP = 7680;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Loader loader;
    private final boolean bed;
    private final float[] samples = new float[WINDOW];
    private final ArrayDeque<BodySoundDetector.Candidate> events = new ArrayDeque<>();
    private final BodySoundDetector detector;
    private Model model; // worker-owned
    private long epoch, nextSample = -1, windowEnd;
    private boolean active, closed, busy, unavailable, dispatched;

    public BodySoundCapture(String callId, String windowTag, Loader loader) {
        this.loader = loader;
        this.bed = "bed".equals(windowTag);
        this.detector = new BodySoundDetector(callId, event -> {
            if (events.size() < 8) events.addLast(event);
        });
    }

    public synchronized void captureState(boolean connected, boolean capturing, boolean muted) {
        boolean enable = bed && connected && capturing && !muted && !closed && !unavailable;
        if (active == enable) return;
        active = enable;
        reset();
    }

    private void reset() {
        epoch++;
        nextSample = -1;
        detector.reset();
        events.clear();
        Arrays.fill(samples, 0);
    }

    public synchronized void offer(byte[] pcm, long firstSample) {
        if (!active || firstSample < 0 || pcm.length % 2 != 0 || pcm.length > 16000) return;
        if (nextSample != firstSample) {
            reset();
            nextSample = firstSample;
            windowEnd = firstSample + WINDOW;
        }
        for (int i = 0; i < pcm.length; i += 2) {
            samples[(int)(nextSample % WINDOW)] = ((pcm[i] & 255) | (pcm[i+1] << 8)) / 32768f;
            if (++nextSample == windowEnd) {
                if (!busy) dispatch();
                windowEnd += STEP;
            }
        }
        detector.advance(nextSample / 16);
    }

    private void dispatch() {
        float[] frame = new float[WINDOW];
        int oldest = (int)(nextSample % WINDOW);
        System.arraycopy(samples, oldest, frame, 0, WINDOW - oldest);
        System.arraycopy(samples, 0, frame, WINDOW - oldest, oldest);
        long generation = epoch, start = (nextSample - WINDOW) / 16;
        busy = true;
        dispatched = true;
        worker.execute(() -> {
            try {
                synchronized (this) { if (!active || epoch != generation) return; }
                if (model == null) model = loader.open();
                float[] scores = model.predict(frame);
                if (scores.length != 521) throw new IllegalArgumentException("yamnet_scores");
                var result = BodySoundDetector.analyze(start, scores, frame);
                synchronized (this) {
                    if (active && epoch == generation && nextSample / 16 - start <= 2475) {
                        detector.enqueue(result);
                        detector.advance(nextSample / 16);
                    }
                }
            } catch (RuntimeException | LinkageError e) {
                synchronized (this) { unavailable = true; active = false; reset(); }
            } finally {
                Arrays.fill(frame, 0);
                synchronized (this) { busy = false; }
            }
        });
    }

    public synchronized void committed(long startMs, long endMs, String text) {
        if (active && nextSample >= 0) detector.committed(startMs, endMs, nextSample / 16, text);
    }

    public synchronized List<BodySoundDetector.Candidate> drain() {
        var out = new ArrayList<>(events);
        events.clear();
        return out;
    }

    public synchronized boolean isUnavailable() { return unavailable; }

    @Override public synchronized void close() {
        if (closed) return;
        closed = true; active = false; reset();
        if (dispatched) worker.execute(() -> { if (model != null) model.close(); });
        worker.shutdown();
    }
}
