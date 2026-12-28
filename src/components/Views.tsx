import { ChevronLeft, ChevronRight, MoreVertical, Play } from 'lucide-react';
import { useRef } from 'react';
import type { MouseEvent } from 'react';
import { useI18n } from '../lib/i18n';
import type { BrowseCard, HomeChip, HomeShelf, PlaylistDetail, TrackItem } from '../types';

function cardToTrack(card: BrowseCard): TrackItem | null {
  if (!card.videoId) return null;
  const parts = card.subtitle.split('•').map((s) => s.trim());
  const artist =
    parts.length > 1 && ['canción', 'video', 'song', 'sencillo'].includes(parts[0].toLowerCase())
      ? parts[1]
      : parts[0] || '';
  return {
    videoId: card.videoId,
    title: card.title,
    artist,
    album: '',
    thumbnail: card.thumbnail,
    duration: '',
    durationSec: 0,
    playlistId: card.playlistId ?? null,
  };
}

function ShelfRow({
  shelf,
  onSelectCard,
  onOpenCardMenu,
}: {
  shelf: HomeShelf;
  onSelectCard: (card: BrowseCard) => void;
  onOpenCardMenu?: (track: TrackItem, x: number, y: number) => void;
}) {
  const { t } = useI18n();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const isFourRowSongs = (shelf.numPerCol ?? 1) >= 3 && shelf.items.length >= 4;

  const scrollRow = (dir: -1 | 1) => {
    rowRef.current?.scrollBy({ left: dir * 620, behavior: 'smooth' });
  };

  const handleCtx = (e: MouseEvent, item: BrowseCard) => {
    const t = cardToTrack(item);
    if (!t || !onOpenCardMenu) return;
    e.preventDefault();
    e.stopPropagation();
    onOpenCardMenu(t, e.clientX, e.clientY);
  };

  return (
    <section className="yw-shelf">
      <div className="yw-shelf-head">
        <h2 className="yw-shelf-title">{shelf.title}</h2>
        {shelf.items.length > 4 && (
          <div className="yw-shelf-actions">
            <button
              className="yw-circle-arrow"
              onClick={() => scrollRow(-1)}
              aria-label={t.previous}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              className="yw-circle-arrow"
              onClick={() => scrollRow(1)}
              aria-label={t.next}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>

      {isFourRowSongs ? (
        <div ref={rowRef} className="yw-song-columns">
          {shelf.items.map((item, ii) => (
            <button
              key={`${item.id}-${ii}`}
              className="yw-mini-row"
              onContextMenu={(e) => handleCtx(e, item)}
              onClick={() => onSelectCard(item)}
            >
              {item.thumbnail ? (
                <img className="yw-mini-art" src={item.thumbnail} alt="" loading="lazy" />
              ) : (
                <div className="yw-mini-art" />
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="yw-card-title">{item.title}</div>
                <div className="yw-card-sub">{item.subtitle}</div>
              </div>
              {item.videoId && onOpenCardMenu && (
                <span
                  className="yw-track-more"
                  role="button"
                  aria-label={t.options}
                  onClick={(e) => {
                    const t = cardToTrack(item);
                    if (!t) return;
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    onOpenCardMenu(t, r.right, r.bottom + 4);
                  }}
                >
                  <MoreVertical size={15} />
                </span>
              )}
            </button>
          ))}
        </div>
      ) : (
        <div ref={rowRef} className="yw-card-row">
          {shelf.items.map((item, ii) => (
            <button
              key={`${item.id}-${ii}`}
              className={`yw-card ${item.wide ? 'wide' : ''}`}
              onContextMenu={(e) => handleCtx(e, item)}
              onClick={() => onSelectCard(item)}
            >
              <div className={`yw-card-art-wrap ${item.wide ? 'wide' : ''}`}>
                {item.thumbnail && (
                  <img className="yw-card-art" src={item.thumbnail} alt="" loading="lazy" />
                )}
                <span className="yw-card-play">
                  <Play size={28} fill="currentColor" style={{ marginLeft: 3 }} />
                </span>
              </div>
              <div className="yw-card-title">{item.title}</div>
              <div className="yw-card-sub">{item.subtitle}</div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function ShelvesView({
  shelves,
  chips,
  loading,
  activeChipParams,
  onSelectChip,
  onSelectCard,
  onOpenCardMenu,
}: {
  shelves: HomeShelf[];
  chips?: HomeChip[];
  loading: boolean;
  activeChipParams?: string | null;
  onSelectChip?: (chip: HomeChip | null) => void;
  onSelectCard: (card: BrowseCard) => void;
  onOpenCardMenu?: (track: TrackItem, x: number, y: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div>
      {chips && chips.length > 0 && onSelectChip && (
        <div className="yw-chips">
          <button
            className={`yw-chip ${!activeChipParams ? 'active' : ''}`}
            onClick={() => onSelectChip(null)}
          >
            {t.all}
          </button>
          {chips.map((chip) => (
            <button
              key={chip.params}
              className={`yw-chip ${activeChipParams === chip.params ? 'active' : ''}`}
              onClick={() => onSelectChip(chip)}
            >
              {chip.text}
            </button>
          ))}
        </div>
      )}

      {loading && shelves.length === 0 ? (
        <div className="yw-empty">{t.loadingMusic}</div>
      ) : shelves.length === 0 ? (
        <div className="yw-empty">{t.emptyShelves}</div>
      ) : (
        shelves.map((shelf, si) => (
          <ShelfRow
            key={`${shelf.title}-${si}`}
            shelf={shelf}
            onSelectCard={onSelectCard}
            onOpenCardMenu={onOpenCardMenu}
          />
        ))
      )}
    </div>
  );
}

export function TrackListView({
  tracks,
  currentId,
  header,
  loading,
  onPlayTrack,
  onPlayAll,
  onOpenTrackMenu,
}: {
  tracks: TrackItem[];
  currentId?: string;
  header?: PlaylistDetail | null;
  loading: boolean;
  onPlayTrack: (track: TrackItem, list: TrackItem[]) => void;
  onPlayAll?: () => void;
  onOpenTrackMenu?: (track: TrackItem, list: TrackItem[], x: number, y: number) => void;
}) {
  const { t } = useI18n();
  if (loading && tracks.length === 0) {
    return <div className="yw-empty">{t.loadingSongs}</div>;
  }
  return (
    <div>
      {header && (
        <div className="yw-pl-hero">
          {header.thumbnail && <img className="yw-pl-hero-art" src={header.thumbnail} alt="" />}
          <div className="yw-pl-hero-info">
            <h1 className="yw-pl-hero-title">{header.title || t.playlistFallback}</h1>
            {header.subtitle && <div className="yw-pl-hero-sub">{header.subtitle}</div>}
            {header.description && <div className="yw-pl-hero-sub">{header.description}</div>}
            {tracks.length > 0 && onPlayAll && (
              <button className="yw-primary-btn" onClick={onPlayAll}>
                <Play size={16} fill="currentColor" />
                <span>{t.play}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {tracks.length === 0 ? (
        <div className="yw-empty">{t.noSongs}</div>
      ) : (
        <div className="yw-track-list">
          {tracks.map((track, i) => (
            <button
              key={`${track.videoId}-${i}`}
              className={`yw-track-row ${track.videoId === currentId ? 'active' : ''}`}
              style={{ gridTemplateColumns: '44px 1fr 180px 56px 32px' }}
              onContextMenu={(e) => {
                if (!onOpenTrackMenu) return;
                e.preventDefault();
                e.stopPropagation();
                onOpenTrackMenu(track, tracks, e.clientX, e.clientY);
              }}
              onClick={() => onPlayTrack(track, tracks)}
            >
              <img className="yw-track-art" src={track.thumbnail} alt="" loading="lazy" />
              <div style={{ minWidth: 0 }}>
                <div className="yw-track-title">{track.title}</div>
                <div className="yw-track-artist">{track.artist}</div>
              </div>
              <div className="yw-track-album">{track.album}</div>
              <div className="yw-track-dur">{track.duration}</div>
              {onOpenTrackMenu && (
                <span
                  className="yw-track-more"
                  role="button"
                  aria-label={t.options}
                  onClick={(e) => {
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    onOpenTrackMenu(track, tracks, r.right, r.bottom + 4);
                  }}
                >
                  <MoreVertical size={16} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
