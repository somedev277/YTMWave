import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { AlbumPalette, VocalFrame } from '../types';

interface VocalGlowProps {
  palette: AlbumPalette;
  playing: boolean;
  frameRef: MutableRefObject<VocalFrame>;
  playerBarRef: MutableRefObject<HTMLElement | null>;
}

const LOBE_POSITIONS = [14, 31, 50, 69, 86];

export function VocalGlow({ palette, playing, frameRef, playerBarRef }: VocalGlowProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const rimRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const lobeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const stateRef = useRef({ palette, playing });

  useEffect(() => {
    stateRef.current = { palette, playing };
  }, [palette, playing]);

  useEffect(() => {
    let rafId = 0;
    let displayLevel = 0;
    let displayPresence = 0;
    const displayBands = [0, 0, 0, 0, 0];

    const render = (now: number) => {
      const { palette: p, playing: isPlaying } = stateRef.current;
      const f = frameRef.current;

      const tLevel = isPlaying ? f.level : 0;
      const tPres = isPlaying ? f.presence : 0;
      displayLevel += (tLevel - displayLevel) * (tLevel > displayLevel ? 0.42 : 0.16);
      displayPresence += (tPres - displayPresence) * (tPres > displayPresence ? 0.3 : 0.12);

      // Gentle breathing drift when singing so lobes feel fluid and alive
      const t = now * 0.0011;
      for (let i = 0; i < 5; i += 1) {
        const tb = isPlaying ? f.bands[i] : 0;
        displayBands[i] += (tb - displayBands[i]) * (tb > displayBands[i] ? 0.38 : 0.15);
        const lobe = lobeRefs.current[i];
        if (!lobe) continue;

        const isCenter = i === 2;
        const energy = Math.min(1, displayBands[i] * 0.72 + displayLevel * (isCenter ? 0.52 : 0.34));
        const driftX = Math.sin(t * (0.72 + i * 0.14) + i * 1.3) * (6 + energy * 10);
        const sx = (isCenter ? 1.0 : 0.88) + energy * (isCenter ? 0.46 : 0.34);
        const sy = 0.28 + energy * (isCenter ? 1.28 : 0.96);
        const op = isPlaying
          ? Math.min(0.95, 0.08 + energy * (isCenter ? 0.84 : 0.66) + displayPresence * 0.1)
          : 0;

        lobe.style.opacity = op.toFixed(3);
        lobe.style.transform = `translate3d(calc(-50% + ${driftX.toFixed(1)}px), 0, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
      }

      const root = rootRef.current;
      if (root) {
        const rootOp = isPlaying ? Math.min(1, 0.18 + displayLevel * 0.82) : 0;
        root.style.opacity = rootOp.toFixed(3);
      }

      const rim = rimRef.current;
      if (rim) {
        const rimOp = isPlaying ? Math.min(0.92, 0.12 + displayLevel * 0.78 + displayPresence * 0.1) : 0;
        const rimScaleX = 0.52 + displayLevel * 0.48;
        rim.style.opacity = rimOp.toFixed(3);
        rim.style.transform = `scaleX(${rimScaleX.toFixed(3)})`;
      }

      const inner = innerRef.current;
      if (inner) {
        const innerOp = isPlaying ? Math.min(0.55, 0.06 + displayLevel * 0.44 + displayPresence * 0.06) : 0;
        inner.style.opacity = innerOp.toFixed(3);
      }

      const bar = playerBarRef.current;
      if (bar) {
        const [r, g, b] = p.rgb;
        const alpha = isPlaying ? 0.18 + displayLevel * 0.42 : 0.18;
        const spread = isPlaying ? -14 + displayLevel * 8 : -14;
        const blur = isPlaying ? 32 + displayLevel * 30 : 30;
        const topRim = isPlaying ? 0.12 + displayLevel * 0.16 : 0.12;
        bar.style.boxShadow =
          `inset 0 1px 0 rgba(255, 255, 255, ${topRim.toFixed(3)}), ` +
          `0 14px ${blur.toFixed(1)}px ${spread.toFixed(1)}px rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)}), ` +
          `0 18px 40px -16px rgba(0, 0, 0, 0.78)`;
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [frameRef, playerBarRef]);

  const colors = [
    palette.secondary,
    palette.primary,
    palette.highlight,
    palette.primary,
    palette.secondary,
  ];

  return (
    <>
      <div ref={rootRef} className="yw-vocal-glow-wrap" aria-hidden="true">
        {LOBE_POSITIONS.map((leftPct, idx) => (
          <div
            key={idx}
            ref={(el) => {
              lobeRefs.current[idx] = el;
            }}
            className={`yw-vocal-lobe ${idx === 2 ? 'center' : ''}`}
            style={{
              left: `${leftPct}%`,
              background: `radial-gradient(ellipse at 50% 88%, ${colors[idx]}e6 0%, ${palette.primary}9c 36%, ${palette.primary}2c 64%, transparent 82%)`,
            }}
          />
        ))}
      </div>
      <div
        ref={innerRef}
        className="yw-vocal-inner"
        aria-hidden="true"
        style={{
          background: `radial-gradient(62% 100% at 50% 100%, ${palette.highlight}55 0%, ${palette.primary}38 42%, transparent 78%)`,
        }}
      />
      <div
        ref={rimRef}
        className="yw-vocal-rim"
        aria-hidden="true"
        style={{
          background: `linear-gradient(90deg, transparent 0%, ${palette.primary}88 20%, ${palette.highlight}f2 50%, ${palette.primary}88 80%, transparent 100%)`,
        }}
      />
    </>
  );
}
