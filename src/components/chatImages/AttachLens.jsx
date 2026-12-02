import { useLayoutEffect, useState } from 'react';

// Magnify the center gently and bend more of the scene into the shoulders.
// Every point on a ray uses the same rounded-rectangle boundary.
function makeLens(width, height, radius, resolutionLimit) {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const cornerX = halfWidth - radius;
  const cornerY = halfHeight - radius;
  const scale = Math.max(width, height) * .27;
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(Math.ceil(halfWidth), resolutionLimit);
  canvas.height = Math.min(Math.ceil(halfHeight), resolutionLimit);
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(canvas.width, canvas.height);

  for (let row = 0; row < canvas.height; row++) {
    const y = (row + .5) * height / canvas.height - halfHeight;
    for (let col = 0; col < canvas.width; col++) {
      const x = (col + .5) * width / canvas.width - halfWidth;
      const ax = Math.abs(x);
      const ay = Math.abs(y);
      let radial = Math.max(ax / halfWidth, ay / halfHeight);
      if (ax > cornerX * radial && ay > cornerY * radial) {
        // Intersect the ray with the corner circle instead of the square corner.
        const length = Math.hypot(ax, ay);
        const along = (ax * cornerX + ay * cornerY) / length;
        const across = (ax * cornerY - ay * cornerX) / length;
        radial = length / (along + Math.sqrt(Math.max(0, radius * radius - across * across)));
      }
      const r = Math.min(radial, 1);
      const bend = .08 + .12 * r ** 2 + .07 * r ** 6;
      const i = (row * canvas.width + col) * 4;
      pixels.data[i] = 255 * (.5 - x * bend / scale);
      pixels.data[i + 1] = 255 * (.5 - y * bend / scale);
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return { image: canvas.toDataURL(), scale };
}

export default function AttachLens({ id, sheet, resolutionLimit = Infinity }) {
  const [lens, setLens] = useState(null);
  useLayoutEffect(() => {
    const element = sheet.current;
    let previousSize = '';
    const observer = new ResizeObserver(() => {
      const { offsetWidth: width, offsetHeight: height } = element;
      if (!width || !height) return;
      const radius = Math.min(parseFloat(getComputedStyle(element).borderTopLeftRadius), width / 2, height / 2);
      const size = `${width}/${height}/${radius}`;
      if (size === previousSize) return;
      previousSize = size;
      setLens(makeLens(width, height, radius, resolutionLimit));
    });
    observer.observe(element, { box: 'border-box' });
    return () => observer.disconnect();
  }, [sheet, resolutionLimit]);

  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" className="dk-attach__filter">
      <defs>
        <filter id={id} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
          {lens && <>
            <feImage href={lens.image} preserveAspectRatio="none" result="lens" />
            <feDisplacementMap in="SourceGraphic" in2="lens" scale={lens.scale} xChannelSelector="R" yChannelSelector="G" />
          </>}
        </filter>
      </defs>
    </svg>
  );
}
