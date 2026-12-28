import { Compass, Heart, Home, ListMusic, Pin, Plus, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../lib/i18n';
import type { ActiveView, PlaylistSummary } from '../types';

function PlaylistThumb({
  src,
  isLiked,
}: {
  src?: string;
  isLiked?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (src && !failed) {
    return (
      <img
        className="yw-pl-thumb"
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <div className={`yw-pl-thumb fallback ${isLiked ? 'liked' : ''}`}>
      {isLiked ? <ThumbsUp size={16} fill="currentColor" /> : <ListMusic size={16} />}
    </div>
  );
}

export function Sidebar({
  mini,
  activeView,
  activePlaylistId,
  playlists,
  onSelectView,
  onSelectPlaylist,
  onCreatePlaylist,
}: {
  mini: boolean;
  activeView: ActiveView;
  activePlaylistId: string | null;
  playlists: PlaylistSummary[];
  onSelectView: (view: ActiveView) => void;
  onSelectPlaylist: (browseId: string) => void;
  onCreatePlaylist: () => void;
}) {
  const { t } = useI18n();
  const liked = playlists.find((p) => p.browseId === 'VLLM' || p.browseId === 'LM');
  const rest = playlists.filter((p) => p.browseId !== 'VLLM' && p.browseId !== 'LM');

  return (
    <aside className="yw-sidebar">
      <button
        className={`yw-nav-item ${activeView === 'home' ? 'active' : ''}`}
        onClick={() => onSelectView('home')}
        title={t.home}
      >
        <Home size={19} />
        <span>{t.home}</span>
      </button>

      <button
        className={`yw-nav-item ${activeView === 'explore' ? 'active' : ''}`}
        onClick={() => onSelectView('explore')}
        title={t.explore}
      >
        <Compass size={19} />
        <span>{t.explore}</span>
      </button>

      <button
        className={`yw-nav-item ${activeView === 'playlist' && activePlaylistId === 'VLLM' ? 'active' : ''}`}
        onClick={() => onSelectPlaylist('VLLM')}
        title={t.library}
      >
        <Heart size={19} />
        <span>{t.library}</span>
      </button>

      {!mini && (
        <>
          <div className="yw-sidebar-divider" />

          <button className="yw-new-pl-btn" onClick={onCreatePlaylist}>
            <Plus size={16} />
            <span>{t.newPlaylist}</span>
          </button>

          <div className="yw-playlist-scroll">
            <button
              className={`yw-pl-item ${activeView === 'playlist' && activePlaylistId === 'VLLM' ? 'active' : ''}`}
              onClick={() => onSelectPlaylist('VLLM')}
            >
              <PlaylistThumb src={liked?.thumbnail} isLiked />
              <div className="yw-pl-meta">
                <div className="yw-pl-title">{liked?.title || t.likedMusic}</div>
                <div className="yw-pl-sub">
                  <Pin size={10} />
                  <span>{t.autoPlaylist}</span>
                </div>
              </div>
            </button>

            {rest.map((p) => (
              <button
                key={p.browseId}
                className={`yw-pl-item ${activeView === 'playlist' && activePlaylistId === p.browseId ? 'active' : ''}`}
                onClick={() => onSelectPlaylist(p.browseId)}
              >
                <PlaylistThumb src={p.thumbnail} />
                <div className="yw-pl-meta">
                  <div className="yw-pl-title">{p.title}</div>
                  {p.subtitle && <div className="yw-pl-sub">{p.subtitle}</div>}
                </div>
              </button>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
