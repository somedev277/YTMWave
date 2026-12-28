import { ListPlus, Loader2, MoreVertical } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { useI18n } from '../lib/i18n';
import type { AlbumPalette, LyricsResult, TrackItem, VocalFrame } from '../types';
import { LyricsView } from './LyricsView';

function OneUiArtworkStage({
  src,
  playing,
  trackKey,
}: {
  src: string;
  playing: boolean;
  trackKey: string;
}) {
  const [shown, setShown] = useState(src);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [phaseKey, setPhaseKey] = useState(trackKey);
  const timerRef = useRef<number | null>(null);
  const shownRef = useRef(src);

  useEffect(() => {
    if (src === shownRef.current) return;
    const prev = shownRef.current;
    shownRef.current = src;
    if (prev) setLeaving(prev);
    setShown(src);
    setPhaseKey(trackKey);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setLeaving(null);
      timerRef.current = null;
    }, 520);
  }, [src, trackKey]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <div className={`yw-np-art-stage ${playing ? 'playing' : ''}`}>
      <div className="yw-np-art-glow" aria-hidden="true" />
      {leaving && (
        <img
          key={`leave-${phaseKey}`}
          className="yw-np-art-img leaving"
          src={leaving}
          alt=""
          aria-hidden="true"
        />
      )}
      <img
        key={`show-${phaseKey}`}
        className={`yw-np-art-img entering ${leaving ? 'animate' : ''}`}
        src={shown}
        alt=""
      />
      <div className="yw-np-art-sheen" aria-hidden="true" />
    </div>
  );
}

export function NowPlayingView({
  open,
  track,
  contextLabel,
  queue,
  queueEpoch,
  loadingMoreQueue,
  lyrics,
  positionSec,
  durationSec,
  playing,
  palette,
  audioRef,
  getPositionSec,
  vocalFrameRef,
  onPlayTrack,
  onLoadMoreQueue,
  onSeekSec,
  onSaveQueue,
  onOpenTrackMenu,
}: {
  open: boolean;
  track: TrackItem;
  contextLabel: string;
  queue: TrackItem[];
  queueEpoch: number;
  loadingMoreQueue?: boolean;
  lyrics: LyricsResult;
  positionSec: number;
  durationSec: number;
  playing: boolean;
  palette: AlbumPalette;
  audioRef?: MutableRefObject<HTMLAudioElement | null>;
  getPositionSec?: () => number;
  vocalFrameRef?: MutableRefObject<VocalFrame>;
  onPlayTrack: (track: TrackItem) => void;
  onLoadMoreQueue?: () => void;
  onSeekSec: (sec: number) => void;
  onSaveQueue: () => void;
  onOpenTrackMenu?: (track: TrackItem, x: number, y: number, fromQueue?: boolean) => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'queue' | 'lyrics' | 'related'>('queue');
  const [avMode, setAvMode] = useState<'song' | 'video'>('song');
  const queueScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (queueScrollRef.current) {
      queueScrollRef.current.scrollTop = 0;
    }
  }, [queueEpoch]);

  const related = useMemo(() => {
    return queue.filter((q) => q.videoId !== track.videoId).slice(0, 18);
  }, [queue, track.videoId]);

  return (
    <section
      className={`yw-nowplaying ${open ? 'open' : ''}`}
      aria-hidden={!open}
    >
      <div className="yw-np-ambient" aria-hidden="true" />
      <div className="yw-np-left">
        <div className="yw-av-toggle">
          <button
            className={`yw-av-btn ${avMode === 'song' ? 'active' : ''}`}
            onClick={() => setAvMode('song')}
          >
            {t.songTab}
          </button>
          <button
            className={`yw-av-btn ${avMode === 'video' ? 'active' : ''}`}
            onClick={() => {
              setAvMode('video');
              setTab('lyrics');
            }}
          >
            {t.videoTab}
          </button>
        </div>

        <OneUiArtworkStage
          src={track.thumbnail}
          playing={playing}
          trackKey={track.videoId}
        />
        <div key={track.videoId} className="yw-np-song-caption">
          <div className="yw-np-song-title">{track.title}</div>
          <div className="yw-np-song-artist">
            {track.artist}
            {track.album ? ` · ${track.album}` : ''}
          </div>
        </div>
      </div>

      <div className="yw-np-right">
        <div className="yw-tabs">
          <button
            className={`yw-tab ${tab === 'queue' ? 'active' : ''}`}
            onClick={() => setTab('queue')}
          >
            {t.upNext}
          </button>
          <button
            className={`yw-tab ${tab === 'lyrics' ? 'active' : ''}`}
            onClick={() => setTab('lyrics')}
          >
            {t.lyrics}
          </button>
          <button
            className={`yw-tab ${tab === 'related' ? 'active' : ''}`}
            onClick={() => setTab('related')}
          >
            {t.related}
          </button>
        </div>

        {tab === 'queue' && (
          <div key="tab-queue" className="yw-tab-panel">
            <div className="yw-queue-header">
              <div style={{ minWidth: 0 }}>
                <div className="yw-queue-ctx-label">{t.playingFrom}</div>
                <div className="yw-queue-ctx-title">{contextLabel || track.artist || 'Mix'}</div>
              </div>
              <button className="yw-save-pill" onClick={onSaveQueue}>
                <ListPlus size={15} />
                <span>{t.save}</span>
              </button>
            </div>

            <div
              ref={queueScrollRef}
              className="yw-queue-scroll"
              onScroll={(e) => {
                if (!onLoadMoreQueue) return;
                const el = e.currentTarget;
                if (el.scrollHeight - el.scrollTop - el.clientHeight < 280) {
                  onLoadMoreQueue();
                }
              }}
            >
              {queue.length === 0 ? (
                <div className="yw-empty">{t.emptyQueue}</div>
              ) : (
                <>
                  {queue.map((item) => (
                    <button
                      key={item.videoId}
                      className={`yw-track-row ${item.videoId === track.videoId ? 'active' : ''}`}
                      style={{ gridTemplateColumns: '44px 1fr 48px 30px' }}
                      onContextMenu={(e) => {
                        if (!onOpenTrackMenu) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenTrackMenu(item, e.clientX, e.clientY, true);
                      }}
                      onClick={() => onPlayTrack(item)}
                    >
                      <img className="yw-track-art" src={item.thumbnail} alt="" loading="lazy" />
                      <div style={{ minWidth: 0 }}>
                        <div className="yw-track-title">{item.title}</div>
                        <div className="yw-track-artist">{item.artist}</div>
                      </div>
                      <div className="yw-track-dur">{item.duration}</div>
                      {onOpenTrackMenu && (
                        <span
                          className="yw-track-more"
                          role="button"
                          aria-label={t.options}
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            onOpenTrackMenu(item, r.right, r.bottom + 4, true);
                          }}
                        >
                          <MoreVertical size={15} />
                        </span>
                      )}
                    </button>
                  ))}
                  {loadingMoreQueue && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        padding: '14px 0 8px',
                        fontSize: 12,
                        color: 'rgba(255,255,255,0.52)',
                      }}
                    >
                      <Loader2 size={14} className="yw-spin" />
                      <span>{t.loadingMoreQueue}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {tab === 'lyrics' && (
          <div key="tab-lyrics" className="yw-tab-panel">
            <LyricsView
              open={open && tab === 'lyrics'}
              lyrics={lyrics}
              positionSec={positionSec}
              durationSec={durationSec}
              playing={playing}
              palette={palette}
              audioRef={audioRef}
              getPositionSec={getPositionSec}
              vocalFrameRef={vocalFrameRef}
              onSeekSec={onSeekSec}
            />
          </div>
        )}

        {tab === 'related' && (
          <div key="tab-related" className="yw-tab-panel">
            <div className="yw-queue-scroll">
              {related.length === 0 ? (
                <div className="yw-empty">{t.emptyRelated}</div>
              ) : (
                related.map((item) => (
                  <button
                    key={item.videoId}
                    className="yw-track-row"
                    style={{ gridTemplateColumns: '44px 1fr 48px 30px' }}
                    onContextMenu={(e) => {
                      if (!onOpenTrackMenu) return;
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenTrackMenu(item, e.clientX, e.clientY, false);
                    }}
                    onClick={() => onPlayTrack(item)}
                  >
                    <img className="yw-track-art" src={item.thumbnail} alt="" loading="lazy" />
                    <div style={{ minWidth: 0 }}>
                      <div className="yw-track-title">{item.title}</div>
                      <div className="yw-track-artist">{item.artist}</div>
                    </div>
                    <div className="yw-track-dur">{item.duration}</div>
                    {onOpenTrackMenu && (
                      <span
                        className="yw-track-more"
                        role="button"
                        aria-label={t.options}
                        onClick={(e) => {
                          e.stopPropagation();
                          const r = e.currentTarget.getBoundingClientRect();
                          onOpenTrackMenu(item, r.right, r.bottom + 4, false);
                        }}
                      >
                        <MoreVertical size={15} />
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
