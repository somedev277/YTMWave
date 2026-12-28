import {
  ChevronUp,
  Loader2,
  MoreVertical,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useRef } from 'react';
import type { MutableRefObject } from 'react';
import { useI18n } from '../lib/i18n';
import type { AlbumPalette, RepeatMode, TrackItem, VocalFrame } from '../types';
import { VocalGlow } from './VocalGlow';
import { WaveSeekBar } from './WaveSeekBar';

function formatTime(sec: number) {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function PlayerBar({
  track,
  playing,
  loading,
  positionSec,
  durationSec,
  volume,
  muted,
  repeat,
  shuffle,
  liked,
  palette,
  expanded,
  audioRef,
  getPositionSec,
  vocalFrameRef,
  onTogglePlay,
  onPrev,
  onNext,
  onSeekRatio,
  onVolumeChange,
  onToggleMute,
  onToggleRepeat,
  onToggleShuffle,
  onToggleLike,
  onToggleExpand,
  onOpenTrackMenu,
}: {
  track: TrackItem | null;
  playing: boolean;
  loading: boolean;
  positionSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  liked: boolean;
  palette: AlbumPalette;
  expanded: boolean;
  audioRef?: MutableRefObject<HTMLAudioElement | null>;
  getPositionSec?: () => number;
  vocalFrameRef: MutableRefObject<VocalFrame>;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekRatio: (ratio: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleRepeat: () => void;
  onToggleShuffle: () => void;
  onToggleLike: () => void;
  onToggleExpand: () => void;
  onOpenTrackMenu?: (track: TrackItem, x: number, y: number) => void;
}) {
  const { t } = useI18n();
  const playerBarRef = useRef<HTMLElement | null>(null);

  return (
    <>
      <div className="yw-pb-fade" />
      <VocalGlow
        palette={palette}
        playing={playing && !loading}
        frameRef={vocalFrameRef}
        playerBarRef={playerBarRef}
      />
      <footer
        ref={playerBarRef}
        className={`yw-playerbar ${track ? 'expandable' : ''}`}
        onContextMenu={(e) => {
          if (!track || !onOpenTrackMenu) return;
          e.preventDefault();
          e.stopPropagation();
          onOpenTrackMenu(track, e.clientX, e.clientY);
        }}
        onClick={(e) => {
          if (!track) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, input, a, canvas, [role="slider"], .yw-seek-slot, .yw-vol-wrap')) {
            return;
          }
          onToggleExpand();
        }}
      >
        <div className="yw-seek-slot">
          <WaveSeekBar
            palette={palette}
            playing={playing && !loading}
            positionSec={positionSec}
            durationSec={durationSec}
            trackKey={track?.videoId}
            audioRef={audioRef}
            getPositionSec={getPositionSec}
            vocalFrameRef={vocalFrameRef}
            onSeekRatio={onSeekRatio}
          />
        </div>

        <div className="yw-pb-left">
          <button className="yw-icon-btn" onClick={onPrev} aria-label={t.previous}>
            <SkipBack size={18} fill="currentColor" />
          </button>
          <button
            className="yw-play-btn"
            onClick={onTogglePlay}
            aria-label={playing ? t.pause : t.play}
          >
            {loading ? (
              <Loader2 size={18} className="yw-spin" />
            ) : playing ? (
              <Pause size={19} fill="currentColor" />
            ) : (
              <Play size={19} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>
          <button className="yw-icon-btn" onClick={onNext} aria-label={t.next}>
            <SkipForward size={18} fill="currentColor" />
          </button>
          <span className="yw-time">
            {formatTime(positionSec)} / {formatTime(durationSec)}
          </span>
        </div>

        <div className="yw-pb-center">
          {track ? (
            <>
              <img
                key={`art-${track.videoId}`}
                className="yw-pb-art yw-track-swap"
                src={track.thumbnail}
                alt=""
                onClick={onToggleExpand}
              />
              <div key={`meta-${track.videoId}`} className="yw-pb-meta yw-track-swap-text" onClick={onToggleExpand}>
                <div className="yw-pb-title">{track.title}</div>
                <div className="yw-pb-artist">
                  {track.artist}
                  {track.album ? ` · ${track.album}` : ''}
                </div>
              </div>
              <div className="yw-pb-actions">
                <button
                  className={`yw-icon-btn ${liked ? 'active' : ''}`}
                  onClick={onToggleLike}
                  aria-label={t.like}
                >
                  <ThumbsUp size={16} fill={liked ? 'currentColor' : 'none'} />
                </button>
                <button className="yw-icon-btn" aria-label={t.dislike}>
                  <ThumbsDown size={16} />
                </button>
                <button
                  className="yw-icon-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (track && onOpenTrackMenu) {
                      const r = e.currentTarget.getBoundingClientRect();
                      onOpenTrackMenu(track, r.right, r.top - 8);
                    } else {
                      onToggleExpand();
                    }
                  }}
                  aria-label={t.moreOptions}
                >
                  <MoreVertical size={16} />
                </button>
              </div>
            </>
          ) : (
            <div className="yw-pb-meta" style={{ textAlign: 'center' }}>
              <div className="yw-pb-title" style={{ opacity: 0.6 }}>{t.nothingPlaying}</div>
              <div className="yw-pb-artist">{t.pickSongPrompt}</div>
            </div>
          )}
        </div>

        <div className="yw-pb-right">
          <div className="yw-vol-wrap">
            <input
              className="yw-vol-slider"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label={t.volume}
            />
            <button className="yw-icon-btn" onClick={onToggleMute} aria-label={t.mute}>
              {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
          </div>
          <button
            className={`yw-icon-btn ${repeat !== 'off' ? 'active' : ''}`}
            onClick={onToggleRepeat}
            aria-label={t.repeat}
            title={repeat === 'one' ? t.repeatOne : repeat === 'all' ? t.repeatAll : t.repeatOff}
          >
            {repeat === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
          </button>
          <button
            className={`yw-icon-btn ${shuffle ? 'active' : ''}`}
            onClick={onToggleShuffle}
            aria-label={t.shuffle}
          >
            <Shuffle size={16} />
          </button>
          <button
            className="yw-icon-btn"
            onClick={onToggleExpand}
            aria-label={expanded ? t.collapsePlayer : t.expandPlayer}
          >
            <ChevronUp size={19} className={`yw-chevron-rot ${expanded ? 'flipped' : ''}`} />
          </button>
        </div>
      </footer>
    </>
  );
}
