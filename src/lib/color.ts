import type { AlbumPalette } from '../types';

export const DEFAULT_PALETTE: AlbumPalette = {
  primary: '#5b8cff',
  secondary: '#8cb0ff',
  highlight: '#d6e3ff',
  glow: 'rgba(91, 140, 255, 0.34)',
  rgb: [91, 140, 255],
};

const cache = new Map<string, AlbumPalette>();

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function rgbToHex(r: number, g: number, b: number) {
  return `#${[r, g, b].map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('')}`;
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function boostVibrance(rgb: [number, number, number]): [number, number, number] {
  const [r, g, b] = rgb;
  const avg = (r + g + b) / 3;
  const maxC = Math.max(r, g, b);
  const sat = maxC > 0 ? (maxC - Math.min(r, g, b)) / maxC : 0;
  const boost = sat < 0.25 ? 1.15 : 1.28;
  let nr = avg + (r - avg) * boost;
  let ng = avg + (g - avg) * boost;
  let nb = avg + (b - avg) * boost;
  const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
  if (lum < 110) {
    const k = 128 / Math.max(24, lum);
    nr *= k;
    ng *= k;
    nb *= k;
  } else if (lum > 215) {
    const k = 205 / lum;
    nr *= k;
    ng *= k;
    nb *= k;
  }
  return [clamp(nr, 0, 255), clamp(ng, 0, 255), clamp(nb, 0, 255)];
}

export async function extractAlbumPalette(imageUrl: string): Promise<AlbumPalette> {
  if (!imageUrl) return DEFAULT_PALETTE;
  const hit = cache.get(imageUrl);
  if (hit) return hit;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(DEFAULT_PALETTE);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let bestScore = -1;
        let bestRgb: [number, number, number] = [91, 140, 255];
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          const lum = (r + g + b) / 3;
          sumR += r;
          sumG += g;
          sumB += b;
          count += 1;
          if (lum > 35 && lum < 230) {
            const score = sat * 1.8 + (1 - Math.abs(lum - 135) / 135) * 0.45;
            if (score > bestScore) {
              bestScore = score;
              bestRgb = [r, g, b];
            }
          }
        }

        const raw: [number, number, number] =
          bestScore > 0.25 || count === 0
            ? bestRgb
            : [sumR / count, sumG / count, sumB / count];

        const primaryRgb = boostVibrance(raw);
        const secondaryRgb = mixRgb(primaryRgb, [255, 255, 255], 0.28);
        const highlightRgb = mixRgb(primaryRgb, [255, 255, 255], 0.58);

        const palette: AlbumPalette = {
          primary: rgbToHex(primaryRgb[0], primaryRgb[1], primaryRgb[2]),
          secondary: rgbToHex(secondaryRgb[0], secondaryRgb[1], secondaryRgb[2]),
          highlight: rgbToHex(highlightRgb[0], highlightRgb[1], highlightRgb[2]),
          glow: `rgba(${Math.round(primaryRgb[0])}, ${Math.round(primaryRgb[1])}, ${Math.round(primaryRgb[2])}, 0.34)`,
          rgb: [Math.round(primaryRgb[0]), Math.round(primaryRgb[1]), Math.round(primaryRgb[2])],
        };

        if (cache.size > 80) cache.clear();
        cache.set(imageUrl, palette);
        resolve(palette);
      } catch {
        resolve(DEFAULT_PALETTE);
      }
    };
    img.onerror = () => resolve(DEFAULT_PALETTE);
    img.src = imageUrl;
  });
}
