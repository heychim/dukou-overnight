"""Small mono PCM feature extractor. No transcription or emotion inference."""
import array
import io
import math
import re
import statistics
import sys
import wave

FEATURES = ('pitch', 'pitch_spread', 'volume', 'volume_spread', 'voiced_ratio', 'pause_ratio')


def analyze(wav_bytes, transcript=''):
    try:
        with wave.open(io.BytesIO(wav_bytes), 'rb') as wav:
            if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, 16000):
                raise ValueError('voice_audio_invalid')
            frames = wav.getnframes()
            if not 16000 <= frames <= 320000:
                raise ValueError('voice_audio_invalid')
            raw = wav.readframes(frames)
            if len(raw) != frames * 2:
                raise ValueError('voice_audio_invalid')
    except (wave.Error, EOFError):
        raise ValueError('voice_audio_invalid') from None
    data = array.array('h', raw)
    if sys.byteorder != 'little':
        data.byteswap()
    # Downsample for bounded autocorrelation; frames 40ms, one every 40ms.
    samples = [n / 32768 for n in data[::4]]
    levels, pitches, clipping = [], [], sum(abs(n) >= 32700 for n in data) / frames
    for start in range(0, len(samples) - 160 + 1, 160):
        chunk = samples[start:start + 160]
        mean = statistics.mean(chunk)
        chunk = [v - mean for v in chunk]
        energy = sum(v * v for v in chunk)
        rms = math.sqrt(energy / len(chunk))
        levels.append(rms)
        if rms < .008:
            continue
        scores = []
        for lag in range(8, 58):
            a, b = chunk[:-lag], chunk[lag:]
            denom = math.sqrt(sum(v*v for v in a) * sum(v*v for v in b))
            scores.append((sum(x*y for x, y in zip(a, b)) / denom if denom else 0, lag))
        peaks = [(score, lag) for i, (score, lag) in enumerate(scores[1:-1], 1)
                 if score >= .65 and score >= scores[i-1][0] and score >= scores[i+1][0]]
        if peaks:
            best = max(score for score, _ in peaks)
            lag = next(lag for score, lag in peaks if score >= best - .05)
            pitches.append(4000 / lag)
    spread = lambda values: statistics.median([abs(v - statistics.median(values)) for v in values]) if values else 0
    features = dict(pitch=statistics.median(pitches) if pitches else 0,
                    pitch_spread=spread(pitches), volume=statistics.median(levels),
                    volume_spread=spread(levels), voiced_ratio=len(pitches)/len(levels),
                    pause_ratio=sum(v < .008 for v in levels)/len(levels))
    # Include internal pauses in elapsed speech time, but exclude quiet lead-in/tail.
    active = [i for i, rms in enumerate(levels) if rms >= .008]
    if active:
        span = levels[active[0]:active[-1] + 1]
        spoken = re.sub(r'[，。！？、；：,.!?…“”‘’—\s]', '', transcript)
        seconds = len(span) * .04
        if (seconds >= 1.5 and len(spoken) >= 6 and re.fullmatch(r'[一-鿿]+', spoken)
                and features['voiced_ratio'] >= .35):
            rate = len(spoken) / seconds
            if 1 <= rate <= 10:
                features['speech_rate'] = round(rate, 2)
        # At least 320 ms of continuous quiet between audible frames.
        features['internal_pause'] = bool(re.search('0{8}', ''.join('1' if n >= .008 else '0' for n in span)))
    return dict(features=features, durationMs=round(frames / 16),
                usable=clipping < .01 and features['voiced_ratio'] >= .25 and features['volume'] >= .008)
