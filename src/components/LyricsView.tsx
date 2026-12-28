import { ArrowDownToLine, Music2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { useI18n } from '../lib/i18n';
import type { AlbumPalette, LyricLine, LyricsResult, VocalFrame } from '../types';

interface WordTiming {
  text: string;
  startFrac: number;
  endFrac: number;
}

interface ProcessedLine {
  key: string;
  timeSec: number;
  endSec: number;
  text: string;
  isGap: boolean;
  words: WordTiming[];
}

function buildWords(text: string): WordTiming[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const weights = tokens.map((w) => {
    const base = Math.max(1.2, w.replace(/[.,!?;:"'()¡¿-]/g, '').length);
    const pause = /[.,!?;:]$/.test(w) ? 1.5 : 0;
    return base + pause;
  });
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;

  return tokens.map((tok, i) => {
    const startFrac = cursor / total;
    cursor += weights[i];
    const endFrac = cursor / total;
    return { text: tok, startFrac, endFrac };
  });
}

function buildProcessedLines(raw: LyricLine[], synced: boolean, durationSec: number): ProcessedLine[] {
  if (raw.length === 0) return [];
  if (!synced) {
    return raw.map((l, i) => ({
      key: `plain-${i}`,
      timeSec: 0,
      endSec: 0,
      text: l.text,
      isGap: false,
      words: [],
    }));
  }

  const cleaned = raw.filter((l) => l.text.trim().length > 0);
  if (cleaned.length === 0) return [];

  const out: ProcessedLine[] = [];

  if (cleaned[0].timeSec >= 4.2) {
    out.push({
      key: 'intro-gap',
      timeSec: 0,
      endSec: cleaned[0].timeSec,
      text: '',
      isGap: true,
      words: [],
    });
  }

  for (let i = 0; i < cleaned.length; i += 1) {
    const cur = cleaned[i];
    const next = cleaned[i + 1];
    const fallbackEnd =
      durationSec > cur.timeSec + 0.5
        ? Math.min(durationSec, cur.timeSec + 8)
        : cur.timeSec + 5;
    const rawNextStart = next ? next.timeSec : fallbackEnd;
    const gap = next ? next.timeSec - cur.timeSec : 0;
    const hasBreak = Boolean(next && gap >= 7.2);
    const lineEnd = hasBreak
      ? Math.min(rawNextStart - 1.2, cur.timeSec + 5.6)
      : Math.max(cur.timeSec + 1.1, rawNextStart);

    out.push({
      key: `l-${i}-${cur.timeSec.toFixed(2)}`,
      timeSec: cur.timeSec,
      endSec: lineEnd,
      text: cur.text,
      isGap: false,
      words: buildWords(cur.text),
    });

    if (hasBreak && next) {
      out.push({
        key: `gap-${i}-${lineEnd.toFixed(2)}`,
        timeSec: lineEnd,
        endSec: next.timeSec,
        text: '',
        isGap: true,
        words: [],
      });
    }
  }

  return out;
}

export function LyricsView({
  open,
  lyrics,
  positionSec,
  durationSec,
  playing,
  palette,
  audioRef,
  getPositionSec,
  vocalFrameRef,
  onSeekSec,
}: {
  open: boolean;
  lyrics: LyricsResult;
  positionSec: number;
  durationSec: number;
  playing: boolean;
  palette: AlbumPalette;
  audioRef?: MutableRefObject<HTMLAudioElement | null>;
  getPositionSec?: () => number;
  vocalFrameRef?: MutableRefObject<VocalFrame>;
  onSeekSec: (sec: number) => void;
}) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLButtonElement | HTMLDivElement | null)[]>([]);
  const wordSpanRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const dotRefs = useRef<Map<string, (HTMLSpanElement | null)[]>>(new Map());
  const activeGlowRef = useRef<number>(0);

  const [userScrolling, setUserScrolling] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);

  const userScrollTimerRef = useRef<number | null>(null);
  const scrollAnimRef = useRef<number | null>(null);
  const programmaticScrollRef = useRef(false);
  const lastCenteredIdxRef = useRef(-1);

  const lines = useMemo(
    () => buildProcessedLines(lyrics.lines, lyrics.synced, durationSec),
    [lyrics.lines, lyrics.synced, durationSec]
  );

  const linesRef = useRef(lines);
  const syncedRef = useRef(lyrics.synced);
  const posRef = useRef(positionSec);
  const activeIdxRef = useRef(-1);
  const openRef = useRef(open);
  const playingRef = useRef(playing);
  const paletteRef = useRef(palette);
  const userScrollingRef = useRef(false);

  useEffect(() => {
    linesRef.current = lines;
    syncedRef.current = lyrics.synced;
    lastCenteredIdxRef.current = -1;
    wordSpanRefs.current.clear();
    dotRefs.current.clear();
    setActiveIdx(-1);
    activeIdxRef.current = -1;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [lines, lyrics.synced]);

  useEffect(() => {
    posRef.current = positionSec;
  }, [positionSec]);

  useEffect(() => {
    openRef.current = open;
    playingRef.current = playing;
    paletteRef.current = palette;
    userScrollingRef.current = userScrolling;
  }, [open, playing, palette, userScrolling]);

  const cancelScrollAnim = useCallback(() => {
    if (scrollAnimRef.current !== null) {
      window.cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }
  }, []);

  const smoothScrollToIdx = useCallback(
    (idx: number, instant = false) => {
      const container = scrollRef.current;
      const el = lineRefs.current[idx];
      if (!container || !el) return;

      // Apple Music upper-third anchor (~34% from top) for generous look-ahead
      const anchor = container.clientHeight * 0.34;
      const targetTop = Math.max(
        0,
        Math.min(
          container.scrollHeight - container.clientHeight,
          el.offsetTop - anchor + el.offsetHeight * 0.38
        )
      );

      cancelScrollAnim();
      if (instant) {
        programmaticScrollRef.current = true;
        container.scrollTop = targetTop;
        window.setTimeout(() => {
          programmaticScrollRef.current = false;
        }, 60);
        return;
      }

      const startTop = container.scrollTop;
      const delta = targetTop - startTop;
      if (Math.abs(delta) < 1) return;

      const duration = Math.min(680, Math.max(380, Math.abs(delta) * 1.45));
      const startTime = performance.now();
      programmaticScrollRef.current = true;

      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration);
        // Smooth Apple-style quintic ease-out
        const eased = 1 - Math.pow(1 - t, 4.2);
        container.scrollTop = startTop + delta * eased;
        if (t < 1) {
          scrollAnimRef.current = window.requestAnimationFrame(step);
        } else {
          scrollAnimRef.current = null;
          window.setTimeout(() => {
            programmaticScrollRef.current = false;
          }, 80);
        }
      };

      scrollAnimRef.current = window.requestAnimationFrame(step);
    },
    [cancelScrollAnim]
  );

  useEffect(() => {
    if (!open || !lyrics.synced || userScrolling || activeIdx < 0) return;
    const isFirst = lastCenteredIdxRef.current === -1;
    if (lastCenteredIdxRef.current !== activeIdx) {
      lastCenteredIdxRef.current = activeIdx;
      smoothScrollToIdx(activeIdx, isFirst);
    }
  }, [activeIdx, lyrics.synced, open, smoothScrollToIdx, userScrolling]);

  useEffect(() => {
    let rafId = 0;

    const tick = () => {
      if (openRef.current && syncedRef.current && linesRef.current.length > 0) {
        const audio = audioRef?.current;
        const t = getPositionSec
          ? getPositionSec()
          : audio && Number.isFinite(audio.currentTime) && audio.src
            ? audio.currentTime
            : posRef.current;
        const list = linesRef.current;

        let idx = 0;
        for (let i = 0; i < list.length; i += 1) {
          if (list[i].timeSec <= t + 0.14) idx = i;
          else break;
        }

        if (idx !== activeIdxRef.current) {
          activeIdxRef.current = idx;
          setActiveIdx(idx);
        }

        const cur = list[idx];
        const voiceRaw = vocalFrameRef && playingRef.current ? vocalFrameRef.current.level : 0;
        activeGlowRef.current += (voiceRaw - activeGlowRef.current) * 0.22;
        const vGlow = activeGlowRef.current;
        const [pr, pg, pb] = paletteRef.current.rgb;

        if (cur && !cur.isGap) {
          const span = Math.max(0.65, cur.endSec - cur.timeSec);
          const lineProg = Math.max(0, Math.min(1, (t - cur.timeSec) / span));

          for (let w = 0; w < cur.words.length; w += 1) {
            const spanEl = wordSpanRefs.current.get(`${cur.key}-${w}`);
            if (!spanEl) continue;
            const wt = cur.words[w];
            const wSpan = Math.max(0.02, wt.endFrac - wt.startFrac);
            const wp = Math.max(0, Math.min(1, (lineProg - wt.startFrac) / wSpan));

            const pct = (wp * 100).toFixed(1);
            const feather = ((Math.min(1, wp + 0.22)) * 100).toFixed(1);
            if (wp <= 0) {
              spanEl.style.backgroundImage = '';
              spanEl.style.color = 'rgba(255, 255, 255, 0.42)';
              spanEl.style.transform = 'translate3d(0, 0, 0)';
              spanEl.style.textShadow = 'none';
            } else if (wp >= 1) {
              spanEl.style.backgroundImage = '';
              spanEl.style.color = 'rgba(255, 255, 255, 0.99)';
              spanEl.style.transform = 'translate3d(0, -1px, 0)';
              spanEl.style.textShadow =
                vGlow > 0.08
                  ? `0 0 ${(10 + vGlow * 16).toFixed(1)}px rgba(${pr}, ${pg}, ${pb}, ${(0.22 + vGlow * 0.34).toFixed(2)})`
                  : '0 0 12px rgba(255, 255, 255, 0.14)';
            } else {
              spanEl.style.backgroundImage = `linear-gradient(90deg, rgba(255,255,255,0.99) 0%, rgba(255,255,255,0.99) ${pct}%, rgba(255,255,255,0.42) ${feather}%, rgba(255,255,255,0.42) 100%)`;
              spanEl.style.color = 'transparent';
              const lift = (-1.6 * Math.sin(wp * Math.PI)).toFixed(2);
              spanEl.style.transform = `translate3d(0, ${lift}px, 0)`;
              spanEl.style.textShadow =
                `0 0 ${(12 + vGlow * 18).toFixed(1)}px rgba(${pr}, ${pg}, ${pb}, ${(0.28 + vGlow * 0.42).toFixed(2)})`;
            }
          }
        } else if (cur && cur.isGap) {
          const dots = dotRefs.current.get(cur.key);
          if (dots) {
            const span = Math.max(0.8, cur.endSec - cur.timeSec);
            const gp = Math.max(0, Math.min(1, (t - cur.timeSec) / span));
            for (let d = 0; d < 3; d += 1) {
              const dotEl = dots[d];
              if (!dotEl) continue;
              const local = Math.max(0, Math.min(1, (gp - d * 0.31) / 0.34));
              const scale = (0.78 + local * 0.42).toFixed(3);
              const op = (0.25 + local * 0.75).toFixed(3);
              dotEl.style.opacity = op;
              dotEl.style.transform = `scale(${scale})`;
            }
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [audioRef, getPositionSec, vocalFrameRef]);

  const markUserScroll = useCallback(() => {
    if (programmaticScrollRef.current || !lyrics.synced) return;
    cancelScrollAnim();
    setUserScrolling(true);
    if (userScrollTimerRef.current) window.clearTimeout(userScrollTimerRef.current);
    userScrollTimerRef.current = window.setTimeout(() => {
      setUserScrolling(false);
    }, 6000);
  }, [cancelScrollAnim, lyrics.synced]);

  useEffect(() => {
    return () => {
      cancelScrollAnim();
      if (userScrollTimerRef.current) window.clearTimeout(userScrollTimerRef.current);
    };
  }, [cancelScrollAnim]);

  const handleResync = () => {
    if (userScrollTimerRef.current) window.clearTimeout(userScrollTimerRef.current);
    setUserScrolling(false);
    if (activeIdx >= 0) {
      lastCenteredIdxRef.current = activeIdx;
      smoothScrollToIdx(activeIdx);
    }
  };

  if (lines.length === 0) {
    return (
      <div className="yw-lyrics-empty">
        <div className="yw-lyrics-empty-icon">
          <Music2 size={28} />
        </div>
        <div className="yw-lyrics-empty-title">{t.noLyricsTitle}</div>
        <div className="yw-lyrics-empty-sub">{t.noLyricsSub}</div>
      </div>
    );
  }

  return (
    <div
      className={`yw-lyrics-stage ${hovered || userScrolling ? 'browse' : ''} ${!lyrics.synced ? 'unsynced' : ''}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {!lyrics.synced && (
        <div className="yw-lyrics-badge">{t.unsyncedLyrics}</div>
      )}

      <div
        ref={scrollRef}
        className="yw-lyrics-scroll"
        onWheel={markUserScroll}
        onTouchMove={markUserScroll}
        onScroll={markUserScroll}
      >
        <div className="yw-lyrics-spacer top" />

        {lines.map((line, i) => {
          const isActive = lyrics.synced && i === activeIdx;
          const isPast = lyrics.synced && i < activeIdx;
          const dist = lyrics.synced && activeIdx >= 0 ? Math.abs(i - activeIdx) : 0;
          const blurPx =
            !lyrics.synced || hovered || userScrolling || dist === 0
              ? 0
              : dist === 1
                ? 0.45
                : dist === 2
                  ? 1.15
                  : Math.min(2.4, 1.45 + (dist - 3) * 0.28);
          const scale =
            !lyrics.synced
              ? 1
              : isActive
                ? 1
                : dist === 1
                  ? 0.94
                  : dist === 2
                    ? 0.915
                    : 0.895;

          if (line.isGap) {
            return (
              <div
                key={line.key}
                ref={(el) => {
                  lineRefs.current[i] = el;
                }}
                className={`yw-lyric-gap ${isActive ? 'active' : ''}`}
                aria-hidden="true"
              >
                {[0, 1, 2].map((d) => (
                  <span
                    key={d}
                    className="yw-lyric-dot"
                    ref={(el) => {
                      const arr = dotRefs.current.get(line.key) ?? [null, null, null];
                      arr[d] = el;
                      dotRefs.current.set(line.key, arr);
                    }}
                  />
                ))}
              </div>
            );
          }

          return (
            <button
              key={line.key}
              ref={(el) => {
                lineRefs.current[i] = el;
              }}
              className={`yw-lyric-line ${isActive ? 'active' : ''} ${isPast ? 'past' : ''} ${dist === 1 ? 'near' : ''} ${dist >= 3 ? 'far' : ''}`}
              style={{
                filter: blurPx > 0 ? `blur(${blurPx.toFixed(2)}px)` : 'none',
                transform: `scale(${scale.toFixed(3)})`,
              }}
              onClick={() => {
                if (lyrics.synced) {
                  if (userScrollTimerRef.current) window.clearTimeout(userScrollTimerRef.current);
                  setUserScrolling(false);
                  onSeekSec(line.timeSec);
                  lastCenteredIdxRef.current = i;
                  smoothScrollToIdx(i);
                }
              }}
            >
              {isActive && lyrics.synced ? (
                <span className="yw-lyric-words">
                  {line.words.map((w, wi) => (
                    <span
                      key={wi}
                      className="yw-lyric-word"
                      ref={(el) => {
                        const k = `${line.key}-${wi}`;
                        if (el) wordSpanRefs.current.set(k, el);
                        else wordSpanRefs.current.delete(k);
                      }}
                    >
                      {w.text}{' '}
                    </span>
                  ))}
                </span>
              ) : (
                line.text
              )}
              {lyrics.synced && (
                <span className="yw-lyric-stamp">
                  {Math.floor(line.timeSec / 60)}:
                  {Math.floor(line.timeSec % 60)
                    .toString()
                    .padStart(2, '0')}
                </span>
              )}
            </button>
          );
        })}

        <div className="yw-lyrics-spacer bottom" />
      </div>

      {lyrics.synced && userScrolling && (
        <button className="yw-resync-pill" onClick={handleResync}>
          <ArrowDownToLine size={14} />
          <span>{t.resync}</span>
        </button>
      )}
    </div>
  );
}
