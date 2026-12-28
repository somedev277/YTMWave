import {
  Link2,
  ListEnd,
  ListMusic,
  ListPlus,
  ListStart,
  Play,
  Plus,
  Radio,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import type { PlaylistSummary, TrackItem } from '../types';

export interface ContextMenuState {
  track: TrackItem;
  list?: TrackItem[];
  contextLabel?: string;
  fromQueue?: boolean;
  x: number;
  y: number;
}

export function TrackContextMenu({
  menu,
  liked,
  onClose,
  onPlayNow,
  onPlayNext,
  onAddToQueue,
  onStartRadio,
  onToggleLike,
  onOpenAddToPlaylist,
  onRemoveFromQueue,
  onCopyLink,
}: {
  menu: ContextMenuState;
  liked: boolean;
  onClose: () => void;
  onPlayNow: (track: TrackItem, list?: TrackItem[], ctx?: string) => void;
  onPlayNext: (track: TrackItem) => void;
  onAddToQueue: (track: TrackItem) => void;
  onStartRadio: (track: TrackItem) => void;
  onToggleLike: (track: TrackItem) => void;
  onOpenAddToPlaylist: (track: TrackItem) => void;
  onRemoveFromQueue: (track: TrackItem) => void;
  onCopyLink: (track: TrackItem) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 12;
    const left = Math.min(menu.x, window.innerWidth - rect.width - pad);
    const top = Math.min(menu.y, window.innerHeight - rect.height - pad);
    setPos({
      left: Math.max(pad, left),
      top: Math.max(pad, top),
    });
  }, [menu.x, menu.y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDismiss = () => onClose();

    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onDismiss);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('wheel', onDismiss, { passive: true });
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onDismiss);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('wheel', onDismiss);
    };
  }, [onClose]);

  const act = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <div
      ref={ref}
      className="yw-ctx-menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="yw-ctx-head">
        {menu.track.thumbnail ? (
          <img className="yw-ctx-art" src={menu.track.thumbnail} alt="" />
        ) : (
          <div className="yw-ctx-art fallback">
            <ListMusic size={15} />
          </div>
        )}
        <div style={{ minWidth: 0 }}>
          <div className="yw-ctx-title">{menu.track.title}</div>
          <div className="yw-ctx-sub">{menu.track.artist || menu.track.album || t.songFallback}</div>
        </div>
      </div>

      <div className="yw-ctx-sep" />

      <button className="yw-ctx-item" onClick={() => act(() => onPlayNow(menu.track, menu.list, menu.contextLabel))}>
        <Play size={15} fill="currentColor" />
        <span>{t.playNow}</span>
      </button>
      <button className="yw-ctx-item" onClick={() => act(() => onPlayNext(menu.track))}>
        <ListStart size={15} />
        <span>{t.playNext}</span>
      </button>
      <button className="yw-ctx-item" onClick={() => act(() => onAddToQueue(menu.track))}>
        <ListEnd size={15} />
        <span>{t.addToQueue}</span>
      </button>
      <button className="yw-ctx-item" onClick={() => act(() => onStartRadio(menu.track))}>
        <Radio size={15} />
        <span>{t.startRadio}</span>
      </button>

      <div className="yw-ctx-sep" />

      <button className="yw-ctx-item" onClick={() => act(() => onOpenAddToPlaylist(menu.track))}>
        <ListPlus size={15} />
        <span>{t.addToPlaylist}</span>
      </button>
      <button className="yw-ctx-item" onClick={() => act(() => onToggleLike(menu.track))}>
        <ThumbsUp size={15} fill={liked ? 'currentColor' : 'none'} />
        <span>{liked ? t.removeFromLiked : t.addToLiked}</span>
      </button>
      {menu.fromQueue && (
        <button className="yw-ctx-item danger" onClick={() => act(() => onRemoveFromQueue(menu.track))}>
          <Trash2 size={15} />
          <span>{t.removeFromQueue}</span>
        </button>
      )}

      <div className="yw-ctx-sep" />

      <button className="yw-ctx-item" onClick={() => act(() => onCopyLink(menu.track))}>
        <Link2 size={15} />
        <span>{t.copyLink}</span>
      </button>
    </div>
  );
}

export function AddToPlaylistModal({
  track,
  playlists,
  onClose,
  onAddToExisting,
  onCreateAndAdd,
}: {
  track: TrackItem;
  playlists: PlaylistSummary[];
  onClose: () => void;
  onAddToExisting: (playlist: PlaylistSummary, track: TrackItem) => void;
  onCreateAndAdd: (name: string, track: TrackItem) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const editable = playlists.filter((p) => p.browseId !== 'VLLM' && p.browseId !== 'LM');

  return (
    <div className="yw-modal-backdrop" onClick={onClose}>
      <div className="yw-modal yw-add-pl-modal" onClick={(e) => e.stopPropagation()}>
        <div className="yw-add-pl-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            {track.thumbnail ? (
              <img className="yw-ctx-art" src={track.thumbnail} alt="" />
            ) : (
              <div className="yw-ctx-art fallback">
                <ListMusic size={15} />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14.5, fontWeight: 700 }}>{t.addToPlaylist}</div>
              <div className="yw-ctx-sub">{track.title}</div>
            </div>
          </div>
          <button className="yw-icon-btn" onClick={onClose} aria-label={t.close}>
            <X size={16} />
          </button>
        </div>

        <form
          className="yw-add-pl-new"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = name.trim();
            if (!clean) return;
            onCreateAndAdd(clean, track);
          }}
        >
          <input
            className="yw-modal-input"
            style={{ flex: 1, height: 36 }}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t.newPlaylistShortPlaceholder}
          />
          <button className="yw-save-pill" type="submit" style={{ height: 36 }}>
            <Plus size={14} />
            <span>{t.create}</span>
          </button>
        </form>

        <div className="yw-add-pl-list">
          {editable.length === 0 ? (
            <div className="yw-empty" style={{ padding: '24px 12px', fontSize: 13 }}>
              {t.emptyPlaylistsModal}
            </div>
          ) : (
            editable.map((pl) => (
              <button
                key={pl.browseId}
                className="yw-add-pl-row"
                onClick={() => onAddToExisting(pl, track)}
              >
                {pl.thumbnail ? (
                  <img className="yw-pl-thumb" style={{ width: 34, height: 34 }} src={pl.thumbnail} alt="" />
                ) : (
                  <div className="yw-pl-thumb fallback" style={{ width: 34, height: 34 }}>
                    <ListMusic size={15} />
                  </div>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="yw-pl-title">{pl.title}</div>
                  <div className="yw-pl-sub">{pl.local ? t.localLabel : pl.subtitle || t.playlistFallback}</div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
