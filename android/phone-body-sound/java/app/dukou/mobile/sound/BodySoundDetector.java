package app.dukou.mobile.sound;

import java.util.ArrayDeque;
import java.util.EnumMap;
import java.util.Map;
import java.util.function.Consumer;

/** Times are relative to the first captured sample, in milliseconds. No audio leaves this module. */
public final class BodySoundDetector {
    public enum Label { pant, moan, vibration, squish, slap }
    public record Candidate(String eventId, String callId, String windowTag, long timestamp,
                     Label label, float score, String source, boolean continuing) {}
    record Window(long start, EnumMap<Label, Float> hits, float voice, boolean fallback, boolean closedVowel) {}
    private enum Words { SILENCE, MOAN_PARTICLE, OTHER }
    private record Commit(long start, long end, long received, Words words) {}
    private static final int[] VOICE = {0, 6, 7, 8, 9, 12, 21, 22, 32, 33, 34, 36, 38, 40, 41};
    private static final int[] SPEECH = {0, 1, 2, 3};
    private static final int[] ORDINARY = {11, 13, 14, 15, 16, 17, 18, 19, 20, 23, 58, 132, 282, 364, 368, 370, 376};
    private final ArrayDeque<Window> pending = new ArrayDeque<>();
    private final ArrayDeque<Commit> commits = new ArrayDeque<>();
    private final EnumMap<Label, Long> previous = new EnumMap<>(Label.class);
    private final EnumMap<Label, Long> lastReport = new EnumMap<>(Label.class);
    private final EnumMap<Label, Boolean> continued = new EnumMap<>(Label.class);
    private final String callId;
    private final Consumer<Candidate> sink;

    BodySoundDetector(String callId, Consumer<Candidate> sink) {
        this.callId = callId;
        this.sink = sink;
    }

    void reset() {
        pending.clear(); commits.clear(); previous.clear(); lastReport.clear(); continued.clear();
    }

    // Only committed coverage on the same PCM clock is admissible, including confirmed silence.
    void committed(long start, long end, long received, String text) {
        if (start < 0 || end <= start || received < end || text == null) return;
        while (commits.size() >= 16) commits.removeFirst();
        // Keep only a coarse match for this covered interval, never the transcript itself.
        Words words = Words.OTHER;
        if (text.isEmpty()) words = Words.SILENCE;
        else if (text.length() <= 128 && text.matches("[嗯哼唔呃\\p{P}\\s]*")
                && text.matches("(?s).*[嗯哼唔呃].*")) words = Words.MOAN_PARTICLE;
        commits.addLast(new Commit(start, end, received, words));
    }

    static float highest(float[] scores, int[] ids) {
        float best = 0;
        for (int i : ids) best = Math.max(best, scores[i]);
        return best;
    }

    static Window analyze(long start, float[] scores, float[] pcm) {
        EnumMap<Label, Float> hits = new EnumMap<>(Label.class);
        float ordinary = highest(scores, ORDINARY);
        float veto = Math.max(ordinary, highest(scores, SPEECH));
        hit(hits, Label.pant, scores[40], .35f, veto);
        hit(hits, Label.moan, Math.max(scores[22], scores[33]), .30f, veto);
        hit(hits, Label.vibration, scores[517], .45f, veto);
        hit(hits, Label.squish, scores[441], .30f, veto);
        hit(hits, Label.slap, scores[461], .45f, veto);
        float voice = highest(scores, VOICE);
        boolean fallback = voice >= .12f && ordinary < .12f && !hits.containsKey(Label.moan)
                && voicedFraction(pcm) >= .30;
        return new Window(start, hits, voice, fallback, fallback && closedVowel(pcm));
    }

    void enqueue(Window window) {
        pending.addLast(window);
    }

    private static void hit(Map<Label,Float> hits, Label label, float score, float threshold, float veto) {
        if (Float.isFinite(score) && score >= threshold && score <= 1 && score > veto) hits.put(label, score);
    }

    void advance(long now) {
        while (!pending.isEmpty()) {
            Window w = pending.peekFirst();
            long end = w.start + 975, deadline = end + 1500;
            if (w.fallback && now < deadline) break;
            pending.removeFirst();
            if (w.fallback && confirmedMoan(w.start, end, deadline, w.closedVowel)) w.hits.put(Label.moan, w.voice);
            for (Label label : Label.values()) {
                Float score = w.hits.get(label);
                Long prior = previous.get(label);
                if (score == null || prior == null || prior + 480 != w.start) continued.remove(label);
                if (score == null) { previous.remove(label); continue; }
                previous.put(label, w.start);
                if (prior == null || prior + 480 != w.start) continue;
                Long last = lastReport.get(label);
                if (last != null && end - last < 4000) continue;
                lastReport.put(label, end);
                boolean ongoing = continued.put(label, true) != null;
                sink.accept(new Candidate(callId + ":" + end + ":" + label, callId, "bed",
                        end, label, score, "yamnet", ongoing));
            }
        }
        commits.removeIf(c -> c.end < now - 4000);
    }

    private boolean confirmedMoan(long start, long end, long deadline, boolean closedVowel) {
        boolean covered = false;
        for (Commit c : commits) {
            if (c.received > deadline || c.start >= end || c.end <= start) continue;
            // No word timestamps within this span: any substantive or ambiguous syllable vetoes it.
            if (c.words == Words.OTHER) return false;
            if (c.start <= start && c.end >= end
                    && (c.words == Words.MOAN_PARTICLE || closedVowel)) covered = true;
        }
        return covered;
    }

    // Ratio of summed narrow-band powers. Used only for a covered interval with no lexical text.
    private static boolean closedVowel(float[] pcm) {
        double low = 0, high = 0;
        for (int hz = 100; hz <= 1500; hz += 50) {
            double coefficient = 2 * Math.cos(2 * Math.PI * hz / 16000);
            for (int start = 0; start + 320 <= pcm.length; start += 320) {
                double a = 0, b = 0;
                for (int i = 0; i < 320; i++) {
                    double next = pcm[start+i] + coefficient * a - b;
                    b = a; a = next;
                }
                double power = a*a + b*b - coefficient*a*b;
                if (hz < 500) low += power; else high += power;
            }
        }
        return low > 0 && high / low < .45;
    }

    // YIN cumulative mean normalized difference on audible 32 ms frames, sampled every 16 ms.
    static double voicedFraction(float[] pcm) {
        int audible = 0, voiced = 0;
        double[] diff = new double[110];
        for (int at = 0; at + 512 <= pcm.length; at += 256) {
            double power = 0;
            for (int i = 0; i < 512; i++) power += pcm[at+i] * pcm[at+i];
            if (power < 512 * .001 * .001) continue;
            audible++;
            double sum = 0;
            for (int lag = 1; lag < diff.length; lag++) {
                double d = 0;
                for (int i = 0; i < 400; i++) {
                    double delta = pcm[at+i] - pcm[at+i+lag];
                    d += delta * delta;
                }
                sum += d;
                diff[lag] = sum == 0 ? 1 : lag * d / sum;
            }
            for (int lag = 2; lag + 1 < diff.length; lag++) {
                if (diff[lag] >= .35 || diff[lag] > diff[lag-1] || diff[lag] >= diff[lag+1]) continue;
                double hz = 16000.0 / lag;
                if (hz >= 150 && hz <= 700) voiced++;
                break;
            }
        }
        return audible > 0 ? (double) voiced / audible : 0;
    }
}
