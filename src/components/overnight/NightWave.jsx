import {useEffect, useState} from 'react';
import {observeNightMeter} from '../phone/nativeTransport.js';

const silence = Array(48).fill(0);

export default function NightWave({id, active, observe = observeNightMeter}) {
  const [levels, setLevels] = useState(silence);
  useEffect(() => {
    setLevels(silence);
    if (!active) return;
    let expiry;
    const stop = observe(id, samples => {
      clearTimeout(expiry);
      if (!Array.isArray(samples) || samples.length !== silence.length) {
        setLevels(silence);
        return;
      }
      setLevels(samples);
      // Lost audio focus or a gap in capture should settle back to quiet.
      expiry = setTimeout(() => setLevels(silence), 550);
    });
    return () => { stop(); clearTimeout(expiry); };
  }, [id, active, observe]);
  return <div className="night-wave" aria-hidden="true">
    {(active ? levels : silence).map((rms, index) => {
      const height = Math.min(1, Math.sqrt(Math.max(0, rms - 28) / 2800));
      const taper = Math.sin(Math.PI * (index + 0.5) / levels.length);
      return <i key={index} style={{transform:`scaleY(${(1.4 + 62 * height * taper) / 64})`}} />;
    })}
  </div>;
}
