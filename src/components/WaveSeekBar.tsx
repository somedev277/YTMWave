import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { useI18n } from '../lib/i18n';
import type { AlbumPalette, VocalFrame } from '../types';

interface RibbonSpec {
  height: number;
  wlA: number;
  wlB: number;
  spA: number;
  spB: number;
  phase: number;
  alpha: number;
}

const speed = (pxPerSecond: number, wavelength: number) =>
  (-Math.PI * 2 * pxPerSecond) / wavelength;

// Exact One UI layered ribbon geometry and negative phase velocity (running toward the thumb)
const ONE_UI_RIBBONS: RibbonSpec[] = [
  { height: 1.0, wlA: 150, wlB: 88, spA: speed(90, 150), spB: speed(60, 88), phase: 0.0, alpha: 1.0 },
  { height: 0.85, wlA: 130, wlB: 75, spA: speed(78, 130), spB: speed(48, 75), phase: 2.1, alpha: 1.0 },
  { height: 0.7, wlA: 120, wlB: 68, spA: speed(96, 120), spB: speed(72, 68), phase: 4.0, alpha: 0.95 },
  { height: 0.55, wlA: 106, wlB: 60, spA: speed(72, 106), spB: speed(54, 60), phase: 5.5, alpha: 0.9 },
];

const BAR_THICKNESS = 4.5;
const THUMB_RADIUS = 6.0;
const THUMB_RING = 1.9;
const TRACK_COLOR = 'rgba(255, 255, 255, 0.4)';
const EDGE_INSET = 13;

function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(from: number, to: number, x: number) {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
}

function flatEnvelope(u: number) {
  return smoothstep(0, 0.3, u) * (1 - smoothstep(0.8, 1, u));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [255, 79, 121];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number) {
  const to = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function lerpHex(hexA: string, hexB: string, t: number) {
  const k = clamp01(t);
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * k, g1 + (g2 - g1) * k, b1 + (b2 - b1) * k);
}

function mixPalette(a: AlbumPalette, b: AlbumPalette, t: number): {
  primary: string;
  secondary: string;
  highlight: string;
  rgb: [number, number, number];
} {
  if (t >= 1) return b;
  if (t <= 0) return a;
  const k = clamp01(t);
  return {
    primary: lerpHex(a.primary, b.primary, k),
    secondary: lerpHex(a.secondary, b.secondary, k),
    highlight: lerpHex(a.highlight, b.highlight, k),
    rgb: [
      Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * k),
      Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * k),
      Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * k),
    ],
  };
}

export function WaveSeekBar({
  palette,
  playing,
  positionSec,
  durationSec,
  trackKey,
  audioRef,
  getPositionSec,
  vocalFrameRef,
  onSeekRatio,
}: {
  palette: AlbumPalette;
  playing: boolean;
  positionSec: number;
  durationSec: number;
  trackKey?: string;
  audioRef?: MutableRefObject<HTMLAudioElement | null>;
  getPositionSec?: () => number;
  vocalFrameRef?: MutableRefObject<VocalFrame>;
  onSeekRatio: (ratio: number) => void;
}) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRatioRef = useRef<number | null>(null);
  const holdRef = useRef<{ ratio: number; until: number } | null>(null);
  const settlingUntilRef = useRef(0);
  const lastTrackKeyRef = useRef<string | undefined>(trackKey);

  const fromPaletteRef = useRef<AlbumPalette>(palette);
  const toPaletteRef = useRef<AlbumPalette>(palette);
  const paletteMixRef = useRef(1);

  const stateRef = useRef({ palette, playing, positionSec, durationSec });

  useEffect(() => {
    if (trackKey && lastTrackKeyRef.current && lastTrackKeyRef.current !== trackKey) {
      settlingUntilRef.current = performance.now() + 850;
      holdRef.current = null;
    }
    lastTrackKeyRef.current = trackKey;
  }, [trackKey]);

  useEffect(() => {
    if (palette.primary !== toPaletteRef.current.primary) {
      const mixed = mixPalette(fromPaletteRef.current, toPaletteRef.current, paletteMixRef.current);
      fromPaletteRef.current = {
        ...toPaletteRef.current,
        primary: mixed.primary,
        secondary: mixed.secondary,
        highlight: mixed.highlight,
        rgb: mixed.rgb,
      };
      toPaletteRef.current = palette;
      paletteMixRef.current = 0;
    }
    stateRef.current = { palette, playing, positionSec, durationSec };
  }, [palette, playing, positionSec, durationSec]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let rafId = 0;
    let lastTs = performance.now();

    // Spring states matching One UI damping & stiffness feel
    let energy = stateRef.current.playing ? 1 : 0;
    let energyVel = 0;
    let thumbScale = 1;
    let thumbVel = 0;

    const draw = (now: number) => {
      const dtMs = Math.min(48, Math.max(1, now - lastTs));
      const dt = dtMs / 1000;
      lastTs = now;

      const st = stateRef.current;
      const isDragging = dragRatioRef.current !== null;
      const isSettling = now < settlingUntilRef.current;

      const width = canvas.clientWidth || 400;
      const height = 30;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pw = Math.round(width * dpr);
      const ph = Math.round(height * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (paletteMixRef.current < 1) {
        paletteMixRef.current = Math.min(1, paletteMixRef.current + dtMs / 320);
      }
      const pal = mixPalette(fromPaletteRef.current, toPaletteRef.current, paletteMixRef.current);

      const targetEnergy = isDragging ? 1.25 : isSettling ? 0 : st.playing ? 1 : 0;
      const eStiff = isSettling ? 56 : 38;
      const eDamp = isSettling ? 15.0 : 7.4;
      const eForce = (targetEnergy - energy) * eStiff - energyVel * eDamp;
      energyVel += eForce * dt;
      energy = Math.max(0, energy + energyVel * dt);

      const targetThumb = isDragging ? 1.38 : 1.0;
      const tForce = (targetThumb - thumbScale) * 260 - thumbVel * 16.5;
      thumbVel += tForce * dt;
      thumbScale = Math.max(0.85, thumbScale + thumbVel * dt);

      let ratio = 0;
      if (dragRatioRef.current !== null) {
        ratio = dragRatioRef.current;
      } else if (holdRef.current && now < holdRef.current.until) {
        ratio = holdRef.current.ratio;
      } else if (st.durationSec > 0) {
        const liveAudio = audioRef?.current;
        const livePos = getPositionSec
          ? getPositionSec()
          : liveAudio && Number.isFinite(liveAudio.currentTime) && liveAudio.src
            ? liveAudio.currentTime
            : st.positionSec;
        ratio = clamp01(livePos / st.durationSec);
      }

      const left = EDGE_INSET;
      const right = width - EDGE_INSET;
      const baseline = height - 9;
      const thumbX = left + (right - left) * ratio;
      const thumbRadius = THUMB_RADIUS * thumbScale;
      const thumbRing = THUMB_RING * thumbScale;
      const trackStart = thumbX + (THUMB_RADIUS + THUMB_RING + 4) * thumbScale;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (trackStart < right) {
        ctx.strokeStyle = TRACK_COLOR;
        ctx.lineWidth = BAR_THICKNESS;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(trackStart, baseline);
        ctx.lineTo(right, baseline);
        ctx.stroke();
      }

      const voiceBoost =
        vocalFrameRef && st.playing && vocalFrameRef.current.level > 0.01
          ? 0.78 + Math.min(1, vocalFrameRef.current.level) * 0.5
          : 1;
      const maxWaveH = 11 * energy * voiceBoost;
      const seconds = (now % 3_600_000) / 1000;
      const span = thumbX - left;

      if (span > 4 && maxWaveH > 0.45) {
        // One UI paper-stack palette: primary, lightened secondary, pale white blend, highlight
        const colors = [
          pal.primary,
          pal.secondary,
          lerpHex(pal.primary, '#ffffff', 0.55),
          pal.highlight,
        ];
        const step = 2.5;
        for (let i = 0; i < ONE_UI_RIBBONS.length; i += 1) {
          const r = ONE_UI_RIBBONS[i];
          ctx.beginPath();
          ctx.moveTo(left, baseline);
          let x = left;
          while (true) {
            const u = clamp01((x - left) / span);
            const dx = x - left;
            const w =
              0.6 * Math.sin((Math.PI * 2 * dx) / r.wlA + r.spA * seconds + r.phase) +
              0.4 * Math.sin((Math.PI * 2 * dx) / r.wlB + r.spB * seconds + r.phase * 1.7);
            const swell = clamp01(0.5 + 0.5 * w);
            const y = baseline - maxWaveH * r.height * flatEnvelope(u) * (0.15 + 0.85 * Math.pow(swell, 1.5));
            ctx.lineTo(x, y);
            if (x >= thumbX) break;
            x = Math.min(x + step, thumbX);
          }
          ctx.lineTo(thumbX, baseline);
          ctx.closePath();
          ctx.globalAlpha = r.alpha;
          ctx.fillStyle = colors[i];
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      if (thumbX > left) {
        ctx.strokeStyle = pal.primary;
        ctx.lineWidth = BAR_THICKNESS;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(left, baseline);
        ctx.lineTo(thumbX, baseline);
        ctx.stroke();
      }

      // One UI thumb: soft colored halo + crisp white ring + solid album-color core
      ctx.save();
      ctx.shadowColor = `rgba(${pal.rgb[0]}, ${pal.rgb[1]}, ${pal.rgb[2]}, 0.62)`;
      ctx.shadowBlur = 11 * thumbScale;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(thumbX, baseline, thumbRadius + thumbRing, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = pal.primary;
      ctx.beginPath();
      ctx.arc(thumbX, baseline, thumbRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [audioRef, getPositionSec, vocalFrameRef]);

  const ratioFromEvent = (clientX: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    return clamp01((clientX - rect.left - EDGE_INSET) / Math.max(1, rect.width - EDGE_INSET * 2));
  };

  return (
    <canvas
      ref={canvasRef}
      role="slider"
      aria-label={t.seekProgress}
      aria-valuemin={0}
      aria-valuemax={durationSec}
      aria-valuenow={Math.round(positionSec)}
      onPointerDown={(e) => {
        if (durationSec <= 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = ratioFromEvent(e.clientX, e.currentTarget);
        dragRatioRef.current = r;
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (dragRatioRef.current === null) return;
        dragRatioRef.current = ratioFromEvent(e.clientX, e.currentTarget);
      }}
      onPointerUp={(e) => {
        if (dragRatioRef.current === null) return;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        const finalRatio = dragRatioRef.current;
        dragRatioRef.current = null;
        holdRef.current = { ratio: finalRatio, until: performance.now() + 900 };
        setDragging(false);
        onSeekRatio(finalRatio);
      }}
      onPointerCancel={() => {
        dragRatioRef.current = null;
        setDragging(false);
      }}
      style={{
        width: '100%',
        height: 30,
        display: 'block',
        cursor: durationSec > 0 ? (dragging ? 'grabbing' : 'pointer') : 'default',
        touchAction: 'none',
      }}
    />
  );
}
