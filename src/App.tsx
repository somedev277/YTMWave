import { getCurrentWindow } from '@tauri-apps/api/window';
import { ChevronLeft, ChevronRight, LogOut, Menu, Minus, Plus, RotateCw, Search, Square, User, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NowPlayingView } from './components/NowPlayingView';
import { PlayerBar } from './components/PlayerBar';
import { Sidebar } from './components/Sidebar';
import { AddToPlaylistModal, TrackContextMenu } from './components/TrackMenu';
import type { ContextMenuState } from './components/TrackMenu';
import { ShelvesView, TrackListView } from './components/Views';
import { api } from './lib/api';
import { extractAlbumPalette, DEFAULT_PALETTE } from './lib/color';
import { TRANSLATIONS, useI18n } from './lib/i18n';
import type { Locale } from './lib/i18n';
import type {
  ActiveView,
  AlbumPalette,
  BrowseCard,
  HistoryEntry,
  HomeChip,
  HomeShelf,
  LyricsResult,
  PlaylistDetail,
  PlaylistSummary,
  PublicAccount,
  RepeatMode,
  TrackItem,
  VocalFrame,
} from './types';

const LS_STATE = 'yw_player_state_v1';
const LS_LOCAL_PLS = 'yw_local_playlists_v1';
const LS_LIKED = 'yw_liked_ids_v1';

interface SavedLocalPlaylist {
  browseId: string;
  title: string;
  tracks: TrackItem[];
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function App() {
  const { locale, t, setLocale } = useI18n();
  const win = getCurrentWindow();
  const [account, setAccount] = useState<PublicAccount>({
    loggedIn: false,
    name: '',
    handle: '',
    avatar: '',
  });
  const [miniSidebar, setMiniSidebar] = useState(false);
  const [view, setView] = useState<ActiveView>('home');
  const [history, setHistory] = useState<HistoryEntry[]>([{ view: 'home' }]);
  const [histIdx, setHistIdx] = useState(0);
  const [activeChipParams, setActiveChipParams] = useState<string | null>(null);
  const [homeChips, setHomeChips] = useState<HomeChip[]>([]);
  const [homeShelves, setHomeShelves] = useState<HomeShelf[]>([]);
  const [exploreShelves, setExploreShelves] = useState<HomeShelf[]>([]);
  const [remotePlaylists, setRemotePlaylists] = useState<PlaylistSummary[]>([]);
  const [localPlaylists, setLocalPlaylists] = useState<SavedLocalPlaylist[]>(() =>
    loadJson<SavedLocalPlaylist[]>(LS_LOCAL_PLS, [])
  );
  const [activePlaylist, setActivePlaylist] = useState<PlaylistDetail | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<TrackItem[]>([]);
  const [loadingView, setLoadingView] = useState(false);

  const savedPlayer = useRef(
    loadJson<{
      track?: TrackItem | null;
      queue?: TrackItem[];
      volume?: number;
      repeat?: RepeatMode;
      shuffle?: boolean;
      context?: string;
    }>(LS_STATE, {})
  );

  const [queue, setQueue] = useState<TrackItem[]>(savedPlayer.current.queue ?? []);
  const [queueEpoch, setQueueEpoch] = useState(0);
  const [loadingMoreQueue, setLoadingMoreQueue] = useState(false);
  const [currentTrack, setCurrentTrack] = useState<TrackItem | null>(savedPlayer.current.track ?? null);
  const [contextLabel, setContextLabel] = useState(savedPlayer.current.context ?? 'Mix');
  const [playing, setPlaying] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(savedPlayer.current.track?.durationSec ?? 0);
  const [volume, setVolume] = useState(savedPlayer.current.volume ?? 0.85);
  const [muted, setMuted] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>(savedPlayer.current.repeat ?? 'off');
  const [shuffle, setShuffle] = useState(savedPlayer.current.shuffle ?? false);
  const [likedIds, setLikedIds] = useState<string[]>(() => loadJson<string[]>(LS_LIKED, []));
  const [expanded, setExpanded] = useState(false);
  const [palette, setPalette] = useState<AlbumPalette>(DEFAULT_PALETTE);
  const [lyrics, setLyrics] = useState<LyricsResult>({ synced: false, lines: [] });
  const [toast, setToast] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [newPlModal, setNewPlModal] = useState(false);
  const [newPlName, setNewPlName] = useState('');
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [addPlTrack, setAddPlTrack] = useState<TrackItem | null>(null);
  const [autostart, setAutostart] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const metaTimerRef = useRef<number | null>(null);
  const playSeqRef = useRef(0);
  const queueGenRef = useRef(0);
  const extendingQueueRef = useRef(false);
  const triedSeedsRef = useRef<Set<string>>(new Set());
  const autoExtendRef = useRef(true);
  const queueRef = useRef<TrackItem[]>(queue);
  const playbackModeRef = useRef<'yt' | 'audio'>('yt');
  const fallbackAttemptedRef = useRef<string>('');
  const currentTrackRef = useRef<TrackItem | null>(currentTrack);
  const ytClockRef = useRef({
    pos: 0,
    ts: 0,
    playing: false,
    dur: 0,
    videoId: '',
  });
  const vocalFrameRef = useRef<VocalFrame>({
    level: 0,
    presence: 0,
    bands: [0, 0, 0, 0, 0],
  });
  const playingRef = useRef(playing);
  const loadingAudioRef = useRef(loadingAudio);

  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    playingRef.current = playing;
    loadingAudioRef.current = loadingAudio;
  }, [playing, loadingAudio]);

  const getPositionSec = useCallback(() => {
    if (playbackModeRef.current === 'yt') {
      const c = ytClockRef.current;
      const est = c.playing ? c.pos + Math.max(0, (performance.now() - c.ts) / 1000) : c.pos;
      return c.dur > 0 ? Math.min(c.dur, Math.max(0, est)) : Math.max(0, est);
    }
    const audio = audioRef.current;
    return audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onVoiceLevel((frame) => {
        const cur = vocalFrameRef.current;
        const isLive = playingRef.current;
        const tL = isLive ? Math.max(0, Math.min(1, Number(frame.l) || 0)) : 0;
        const tP = isLive ? Math.max(0, Math.min(1, Number(frame.p) || 0)) : 0;
        const kL = tL > cur.level ? 0.62 : 0.22;
        const kP = tP > cur.presence ? 0.45 : 0.2;
        cur.level += (tL - cur.level) * kL;
        cur.presence += (tP - cur.presence) * kP;
        const src = Array.isArray(frame.b) ? frame.b : [];
        for (let i = 0; i < 5; i += 1) {
          const tb = isLive ? Math.max(0, Math.min(1, Number(src[i]) || 0)) : 0;
          cur.bands[i] += (tb - cur.bands[i]) * (tb > cur.bands[i] ? 0.58 : 0.22);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, []);

  const allPlaylists: PlaylistSummary[] = [
    ...remotePlaylists,
    ...localPlaylists.map((p) => ({
      browseId: p.browseId,
      title: p.title,
      subtitle: t.songsCount(p.tracks.length),
      thumbnail: p.tracks[0]?.thumbnail || '',
      local: true,
    })),
  ];

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3000);
  }, []);

  const pushHistory = useCallback(
    (entry: HistoryEntry) => {
      setHistory((prev) => [...prev.slice(0, histIdx + 1), entry]);
      setHistIdx((i) => i + 1);
    },
    [histIdx]
  );

  const loadAccountAndData = useCallback(async () => {
    setLoadingView(true);
    try {
      const acc = await api.getAccount();
      setAccount(acc);
      const [homeFeed, libs] = await Promise.all([
        api.getHome().catch(() => ({ chips: [], shelves: [] })),
        acc.loggedIn ? api.getLibraryPlaylists().catch(() => []) : Promise.resolve([]),
      ]);
      setHomeChips(homeFeed.chips);
      setHomeShelves(homeFeed.shelves);
      setRemotePlaylists(libs);
      const refreshedAcc = await api.getAccount();
      setAccount(refreshedAcc);
      if (refreshedAcc.loggedIn && refreshedAcc.sessionExpired) {
        showToast(t.toastSessionExpired);
      }
    } catch {
      showToast(t.toastLoadHomeFailed);
    } finally {
      setLoadingView(false);
    }
  }, [showToast, t.toastLoadHomeFailed, t.toastSessionExpired]);

  useEffect(() => {
    loadAccountAndData();
    api.getAutostart().then(setAutostart).catch(() => {});
    let unlisten: (() => void) | undefined;
    api.onAuthChanged((acc) => {
      setAccount(acc);
      loadAccountAndData();
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [loadAccountAndData]);

  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--yw-accent', palette.primary);
    root.setProperty('--yw-accent-rgb', palette.rgb.join(', '));
    root.setProperty('--yw-ar', String(palette.rgb[0]));
    root.setProperty('--yw-ag', String(palette.rgb[1]));
    root.setProperty('--yw-ab', String(palette.rgb[2]));
  }, [palette]);

  useEffect(() => {
    if (!currentTrack) return;
    extractAlbumPalette(currentTrack.thumbnail).then(setPalette);
    const id = currentTrack.videoId;
    const timer = window.setTimeout(() => {
      if (currentTrackRef.current?.videoId !== id) return;
      api.getLyrics(currentTrack.title, currentTrack.artist, currentTrack.durationSec)
        .then((res) => {
          if (currentTrackRef.current?.videoId === id) setLyrics(res);
        })
        .catch(() => {
          if (currentTrackRef.current?.videoId === id) setLyrics({ synced: false, lines: [] });
        });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [currentTrack?.videoId]);

  useEffect(() => {
    try {
      localStorage.setItem(
        LS_STATE,
        JSON.stringify({ track: currentTrack, queue: queue.slice(0, 40), volume, repeat, shuffle, context: contextLabel })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [currentTrack, queue, volume, repeat, shuffle, contextLabel]);

  useEffect(() => {
    localStorage.setItem(LS_LOCAL_PLS, JSON.stringify(localPlaylists));
  }, [localPlaylists]);

  useEffect(() => {
    localStorage.setItem(LS_LIKED, JSON.stringify(likedIds));
  }, [likedIds]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.volume = muted ? 0 : volume;
    api.ytVolume(volume, muted).catch(() => {});
  }, [volume, muted]);

  const extendQueue = useCallback(async () => {
    if (!autoExtendRef.current || extendingQueueRef.current) return;
    const currentList = queueRef.current;
    if (currentList.length === 0) return;

    // Pick the furthest-back untried track in the queue as the radio seed
    let seed: TrackItem | undefined;
    for (let i = currentList.length - 1; i >= 0; i -= 1) {
      if (!triedSeedsRef.current.has(currentList[i].videoId)) {
        seed = currentList[i];
        break;
      }
    }
    if (!seed) return;

    triedSeedsRef.current.add(seed.videoId);
    extendingQueueRef.current = true;
    setLoadingMoreQueue(true);
    const gen = queueGenRef.current;
    try {
      const more = await api.getMoreUpNext(seed.videoId, currentList);
      if (queueGenRef.current !== gen) return;
      if (more.length > 0) {
        setQueue((prev) => {
          const existingIds = new Set(prev.map((p) => p.videoId));
          const uniqueNew = more.filter((m) => !existingIds.has(m.videoId));
          return uniqueNew.length > 0 ? [...prev, ...uniqueNew] : prev;
        });
      }
    } catch {
      // Allow retrying this seed later on transient errors
      triedSeedsRef.current.delete(seed.videoId);
    } finally {
      if (queueGenRef.current === gen) {
        extendingQueueRef.current = false;
        setLoadingMoreQueue(false);
      }
    }
  }, []);

  const playTrack = useCallback(
    async (track: TrackItem, list?: TrackItem[], ctx?: string) => {
      const audio = audioRef.current;
      if (!audio) return;

      const seq = ++playSeqRef.current;
      if (metaTimerRef.current) {
        window.clearTimeout(metaTimerRef.current);
        metaTimerRef.current = null;
      }

      // Fire the hidden player command immediately before any React/network/canvas work
      playbackModeRef.current = 'yt';
      fallbackAttemptedRef.current = '';
      ytClockRef.current = {
        pos: 0,
        ts: performance.now(),
        playing: false,
        dur: track.durationSec || 0,
        videoId: track.videoId,
      };
      const playPromise = api.ytPlay(track.videoId, muted ? 0 : volume);

      if (audio.src) {
        audio.pause();
        audio.removeAttribute('src');
      }

      setCurrentTrack(track);
      if (ctx) setContextLabel(ctx);
      setPositionSec(0);
      setDurationSec(track.durationSec || 0);
      setLoadingAudio(true);

      const isNewQueue = !list || list.length === 0 || list !== queueRef.current;

      if (list && list.length > 0) {
        if (isNewQueue) {
          queueGenRef.current += 1;
          extendingQueueRef.current = false;
          setLoadingMoreQueue(false);
          triedSeedsRef.current.clear();
          autoExtendRef.current = false;
          setQueueEpoch((e) => e + 1);
        }
        setQueue(list);
        if (!isNewQueue && autoExtendRef.current) {
          const idx = list.findIndex((t) => t.videoId === track.videoId);
          if (idx >= 0 && list.length - 1 - idx <= 6) {
            extendQueue();
          }
        }
      } else {
        queueGenRef.current += 1;
        extendingQueueRef.current = false;
        setLoadingMoreQueue(false);
        triedSeedsRef.current = new Set([track.videoId]);
        autoExtendRef.current = true;
        setQueueEpoch((e) => e + 1);
      }

      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist || track.album || 'YTMWave',
          album: track.album || 'YTMWave',
          artwork: track.thumbnail
            ? [{ src: track.thumbnail, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });
      }

      // Defer non-critical side requests so the cold audio stream gets full bandwidth first
      const gen = queueGenRef.current;
      const shouldFetchUpNext = !list || list.length === 0;
      metaTimerRef.current = window.setTimeout(() => {
        if (playSeqRef.current !== seq) return;
        if (shouldFetchUpNext) {
          api
            .getUpNext(track.videoId, track.playlistId)
            .then((nextItems) => {
              if (playSeqRef.current !== seq || queueGenRef.current !== gen) return;
              if (nextItems.length > 0) {
                setQueue(nextItems);
              }
            })
            .catch(() => {});
        }
        api
          .ytMeta(
            track.title,
            track.artist || track.album || 'YTMWave',
            track.album || 'YTMWave',
            track.thumbnail || ''
          )
          .catch(() => {});
        if ('mediaSession' in navigator && track.thumbnail) {
          api
            .getProxyBase()
            .then((base) => {
              if (playSeqRef.current !== seq) return;
              const localThumb = `${base}/thumb?url=${encodeURIComponent(track.thumbnail)}`;
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => {
                if (playSeqRef.current !== seq) return;
                try {
                  const c = document.createElement('canvas');
                  c.width = 512;
                  c.height = 512;
                  const ctx2d = c.getContext('2d');
                  if (!ctx2d) return;
                  ctx2d.drawImage(img, 0, 0, 512, 512);
                  navigator.mediaSession.metadata = new MediaMetadata({
                    title: track.title,
                    artist: track.artist || track.album || 'YTMWave',
                    album: track.album || 'YTMWave',
                    artwork: [{ src: c.toDataURL('image/png'), sizes: '512x512', type: 'image/png' }],
                  });
                } catch {
                  // Keep direct thumbnail URL fallback
                }
              };
              img.src = localThumb;
            })
            .catch(() => {});
        }
      }, 350);

      try {
        await playPromise;
        if (playSeqRef.current !== seq) return;
      } catch {
        if (playSeqRef.current !== seq) return;
        playbackModeRef.current = 'audio';
        fallbackAttemptedRef.current = track.videoId;
        try {
          const streamUrl = await api.resolveAudio(track.videoId);
          if (playSeqRef.current !== seq) return;
          audio.src = streamUrl;
          await audio.play();
          if (playSeqRef.current !== seq) return;
          setPlaying(true);
        } catch (err) {
          if (playSeqRef.current !== seq) return;
          setPlaying(false);
          const detail = err instanceof Error ? err.message : String(err || '');
          const clean = detail.length > 72 ? `${detail.slice(0, 72)}...` : detail;
          showToast(t.toastPlayError(clean));
        } finally {
          if (playSeqRef.current === seq) setLoadingAudio(false);
        }
      }
    },
    [extendQueue, muted, showToast, t, volume]
  );

  const runFallbackAudio = useCallback(
    async (track: TrackItem) => {
      const audio = audioRef.current;
      if (!audio) return;
      if (fallbackAttemptedRef.current === track.videoId) return;
      fallbackAttemptedRef.current = track.videoId;
      playbackModeRef.current = 'audio';
      const seq = playSeqRef.current;
      setLoadingAudio(true);
      api.ytPause().catch(() => {});
      try {
        const streamUrl = await api.resolveAudio(track.videoId);
        if (playSeqRef.current !== seq) return;
        audio.src = streamUrl;
        await audio.play();
        if (playSeqRef.current !== seq) return;
        setPlaying(true);
      } catch {
        if (playSeqRef.current !== seq) return;
        setPlaying(false);
        showToast(t.toastPlayError());
      } finally {
        if (playSeqRef.current === seq) setLoadingAudio(false);
      }
    },
    [showToast, t]
  );

  const seekToSec = useCallback((sec: number) => {
    const clean = Math.max(0, sec);
    if (playbackModeRef.current === 'yt') {
      ytClockRef.current = {
        ...ytClockRef.current,
        pos: clean,
        ts: performance.now(),
      };
      api.ytSeek(clean).catch(() => {});
    } else {
      const audio = audioRef.current;
      if (audio) audio.currentTime = clean;
    }
    setPositionSec(clean);
  }, []);

  const setPlaybackActive = useCallback(
    (wantPlay: boolean) => {
      if (!currentTrack) return;
      if (playbackModeRef.current === 'yt') {
        if (ytClockRef.current.videoId !== currentTrack.videoId) {
          if (wantPlay) playTrack(currentTrack, queue, contextLabel);
          return;
        }
        if (wantPlay) {
          api.ytResume().catch(() => {});
          ytClockRef.current = {
            ...ytClockRef.current,
            ts: performance.now(),
            playing: true,
          };
          setPlaying(true);
        } else {
          api.ytPause().catch(() => {});
          ytClockRef.current = {
            ...ytClockRef.current,
            pos: getPositionSec(),
            ts: performance.now(),
            playing: false,
          };
          setPlaying(false);
        }
        return;
      }
      const audio = audioRef.current;
      if (!audio) return;
      if (wantPlay) {
        if (!audio.src) {
          playTrack(currentTrack, queue, contextLabel);
          return;
        }
        audio.play().then(() => setPlaying(true)).catch(() => {});
      } else {
        audio.pause();
        setPlaying(false);
      }
    },
    [contextLabel, currentTrack, getPositionSec, playTrack, queue]
  );

  const togglePlay = useCallback(() => {
    setPlaybackActive(!playing);
  }, [playing, setPlaybackActive]);

  const playNext = useCallback(() => {
    if (!currentTrack || queue.length === 0) return;
    if (repeat === 'one') {
      seekToSec(0);
      if (playbackModeRef.current === 'yt') {
        api.ytResume().catch(() => {});
      } else {
        audioRef.current?.play().catch(() => {});
      }
      return;
    }
    const idx = queue.findIndex((t) => t.videoId === currentTrack.videoId);
    const nextIdx = shuffle && queue.length > 1
      ? Math.floor(Math.random() * queue.length)
      : (idx + 1) % queue.length;
    if (repeat === 'off' && !shuffle && idx === queue.length - 1) {
      if (autoExtendRef.current) {
        extendQueue();
      }
      setPlaying(false);
      return;
    }
    if (autoExtendRef.current && queue.length - 1 - nextIdx <= 6) {
      extendQueue();
    }
    const next = queue[nextIdx];
    if (next) playTrack(next, queue, contextLabel);
  }, [contextLabel, currentTrack, extendQueue, playTrack, queue, repeat, seekToSec, shuffle]);

  const playPrev = useCallback(() => {
    if (getPositionSec() > 4) {
      seekToSec(0);
      return;
    }
    if (!currentTrack || queue.length === 0) return;
    const idx = queue.findIndex((t) => t.videoId === currentTrack.videoId);
    const prev = queue[(idx - 1 + queue.length) % queue.length];
    if (prev) playTrack(prev, queue, contextLabel);
  }, [contextLabel, currentTrack, getPositionSec, playTrack, queue, seekToSec]);

  const playNextRef = useRef(playNext);
  const runFallbackRef = useRef(runFallbackAudio);

  useEffect(() => {
    runFallbackRef.current = runFallbackAudio;
  }, [runFallbackAudio]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onYtPlayerState((ev) => {
        if (playbackModeRef.current !== 'yt') return;
        const active = currentTrackRef.current;
        if (!active || !ev.videoId || ev.videoId !== active.videoId) return;

        if (ev.error && ev.error > 0) {
          runFallbackRef.current(active);
          return;
        }

        const pos = Number.isFinite(ev.currentTime) ? Number(ev.currentTime) : 0;
        const dur = Number.isFinite(ev.duration) && Number(ev.duration) > 0 ? Number(ev.duration) : 0;
        const isPlay = ev.state === 1;
        ytClockRef.current = {
          pos,
          ts: performance.now(),
          playing: isPlay,
          dur: dur || ytClockRef.current.dur,
          videoId: ev.videoId,
        };
        setPositionSec(pos);
        if (dur > 0) setDurationSec(dur);

        if ('mediaSession' in navigator && dur > 0) {
          try {
            navigator.mediaSession.setPositionState({
              duration: dur,
              position: Math.min(dur, pos),
              playbackRate: 1,
            });
          } catch {
            // Ignore transient sync error
          }
        }

        if (ev.state === 1) {
          setPlaying(true);
          setLoadingAudio(false);
        } else if (ev.state === 2) {
          setPlaying(false);
          setLoadingAudio(false);
        } else if (ev.state === 3) {
          if (!playingRef.current) setLoadingAudio(true);
        } else if (ev.state === 0) {
          setPlaying(false);
          playNextRef.current();
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, []);

  const togglePlayRef = useRef(togglePlay);
  const setPlaybackActiveRef = useRef(setPlaybackActive);
  const playPrevRef = useRef(playPrev);
  const seekToSecRef = useRef(seekToSec);
  const getPositionSecRef = useRef(getPositionSec);
  const lastMediaActionRef = useRef<{ action: string; ts: number }>({ action: '', ts: 0 });

  useEffect(() => {
    togglePlayRef.current = togglePlay;
    setPlaybackActiveRef.current = setPlaybackActive;
    playNextRef.current = playNext;
    playPrevRef.current = playPrev;
    seekToSecRef.current = seekToSec;
    getPositionSecRef.current = getPositionSec;
  }, [getPositionSec, playNext, playPrev, seekToSec, setPlaybackActive, togglePlay]);

  useEffect(() => {
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = currentTrack
          ? playing
            ? 'playing'
            : 'paused'
          : 'none';
      } catch {
        // Ignore unsupported playbackState assignment
      }
    }
  }, [currentTrack, playing]);

  useEffect(() => {
    let unlistenAction: (() => void) | undefined;
    let unlistenSeek: (() => void) | undefined;

    api
      .onTrayAction((action) => {
        const now = performance.now();
        if (
          lastMediaActionRef.current.action === action &&
          now - lastMediaActionRef.current.ts < 180
        ) {
          return;
        }
        lastMediaActionRef.current = { action, ts: now };
        if (action === 'toggle-play') togglePlayRef.current();
        else if (action === 'play') setPlaybackActiveRef.current(true);
        else if (action === 'pause') setPlaybackActiveRef.current(false);
        else if (action === 'next') playNextRef.current();
        else if (action === 'prev') playPrevRef.current();
      })
      .then((fn) => {
        unlistenAction = fn;
      });

    api
      .onMediaSeek(({ mode, value }) => {
        if (!Number.isFinite(value)) return;
        if (mode === 'seek-to') seekToSecRef.current(value);
        else seekToSecRef.current(getPositionSecRef.current() + value);
      })
      .then((fn) => {
        unlistenSeek = fn;
      });

    return () => {
      unlistenAction?.();
      unlistenSeek?.();
    };
  }, []);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.setActionHandler('play', () => setPlaybackActiveRef.current(true));
    navigator.mediaSession.setActionHandler('pause', () => setPlaybackActiveRef.current(false));
    navigator.mediaSession.setActionHandler('stop', () => setPlaybackActiveRef.current(false));
    navigator.mediaSession.setActionHandler('nexttrack', () => playNextRef.current());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrevRef.current());
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === 'MediaPlayPause') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'MediaTrackNext') {
        e.preventDefault();
        playNext();
      } else if (e.key === 'MediaTrackPrevious') {
        e.preventDefault();
        playPrev();
      } else if (e.key === 'MediaStop') {
        e.preventDefault();
        setPlaybackActive(false);
      } else if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowRight') {
        e.preventDefault();
        playNext();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowLeft') {
        e.preventDefault();
        playPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const maxDur = durationSec > 0 ? durationSec : ytClockRef.current.dur;
        const nextPos = getPositionSec() + 5;
        seekToSec(maxDur > 0 ? Math.min(maxDur, nextPos) : nextPos);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekToSec(Math.max(0, getPositionSec() - 5));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.min(1, Number((v + 0.05).toFixed(2))));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.max(0, Number((v - 0.05).toFixed(2))));
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((m) => !m);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setMenuOpen(false);
        setNewPlModal(false);
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [durationSec, getPositionSec, playNext, playPrev, seekToSec, setPlaybackActive, togglePlay]);

  const navigateTo = useCallback(
    async (entry: HistoryEntry, record = true) => {
      setExpanded(false);
      setView(entry.view);
      if (record) pushHistory(entry);

      if (entry.view === 'explore' && exploreShelves.length === 0) {
        setLoadingView(true);
        api
          .getExplore()
          .then((feed) => setExploreShelves(feed.shelves))
          .catch(() => {})
          .finally(() => setLoadingView(false));
      } else if (entry.view === 'playlist' && entry.playlistId) {
        const local = localPlaylists.find((p) => p.browseId === entry.playlistId);
        if (local) {
          setActivePlaylist({
            browseId: local.browseId,
            title: local.title,
            subtitle: t.localPlaylistSubtitle(local.tracks.length),
            description: '',
            thumbnail: local.tracks[0]?.thumbnail || '',
            tracks: local.tracks,
          });
          return;
        }
        setLoadingView(true);
        try {
          const detail = await api.getPlaylist(entry.playlistId);
          setActivePlaylist(detail);
        } catch {
          showToast(t.toastPlaylistOpenFailed);
        } finally {
          setLoadingView(false);
        }
      } else if (entry.view === 'search' && entry.query) {
        setSearchQuery(entry.query);
        setLoadingView(true);
        try {
          const rows = await api.searchTracks(entry.query);
          setSearchResults(rows);
        } catch {
          showToast(t.toastSearchFailed);
        } finally {
          setLoadingView(false);
        }
      }
    },
    [exploreShelves.length, localPlaylists, pushHistory, showToast, t]
  );

  const handleSelectChip = async (chip: HomeChip | null) => {
    const nextParams = chip ? chip.params : null;
    setActiveChipParams(nextParams);
    setView('home');
    setLoadingView(true);
    try {
      const feed = await api.getHome(nextParams);
      if (feed.chips.length > 0) setHomeChips(feed.chips);
      setHomeShelves(feed.shelves);
    } catch {
      showToast(t.toastFilterFailed);
    } finally {
      setLoadingView(false);
    }
  };

  const handleSelectCard = (card: BrowseCard) => {
    if (card.kind === 'song' && card.videoId) {
      playTrack(
        {
          videoId: card.videoId,
          title: card.title,
          artist: card.subtitle,
          album: '',
          thumbnail: card.thumbnail,
          duration: '',
          durationSec: 0,
          playlistId: card.playlistId ?? null,
        },
        undefined,
        card.subtitle || 'Mix'
      );
    } else if (card.browseId) {
      navigateTo({ view: 'playlist', playlistId: card.browseId });
    }
  };

  const handleCreatePlaylist = () => {
    const clean = newPlName.trim();
    if (!clean) return;
    const id = `local-${Date.now()}`;
    const created: SavedLocalPlaylist = {
      browseId: id,
      title: clean,
      tracks: currentTrack ? [currentTrack] : [],
    };
    setLocalPlaylists((prev) => [created, ...prev]);
    setNewPlName('');
    setNewPlModal(false);
    showToast(t.toastPlaylistCreated(clean));
    navigateTo({ view: 'playlist', playlistId: id });
  };

  const handleSaveQueueAsPlaylist = () => {
    if (queue.length === 0) return;
    const title = contextLabel && contextLabel !== 'Mix' ? contextLabel : `Mix ${new Date().toLocaleDateString()}`;
    const id = `local-${Date.now()}`;
    setLocalPlaylists((prev) => [{ browseId: id, title, tracks: queue.slice(0, 50) }, ...prev]);
    showToast(t.toastQueueSaved(title));
  };

  const handlePlayNextInQueue = useCallback(
    (track: TrackItem) => {
      if (!currentTrack) {
        playTrack(track, [track], track.artist || 'Mix');
        return;
      }
      setQueue((prev) => {
        const filtered = prev.filter((t) => t.videoId !== track.videoId);
        const curIdx = filtered.findIndex((t) => t.videoId === currentTrack.videoId);
        if (curIdx >= 0) {
          filtered.splice(curIdx + 1, 0, track);
          return filtered;
        }
        return [currentTrack, track, ...filtered];
      });
      showToast(t.toastPlayingNext(track.title));
    },
    [currentTrack, playTrack, showToast, t]
  );

  const handleAddToQueue = useCallback(
    (track: TrackItem) => {
      if (!currentTrack) {
        playTrack(track, [track], track.artist || 'Mix');
        return;
      }
      setQueue((prev) => {
        if (prev.some((t) => t.videoId === track.videoId)) return prev;
        return [...prev, track];
      });
      showToast(t.toastAddedToQueue(track.title));
    },
    [currentTrack, playTrack, showToast, t]
  );

  const handleStartRadio = useCallback(
    async (track: TrackItem) => {
      autoExtendRef.current = true;
      playTrack(track, undefined, t.radioContext(track.title));
    },
    [playTrack, t]
  );

  const handleToggleLikeTrack = useCallback(
    (track: TrackItem) => {
      setLikedIds((prev) => {
        const has = prev.includes(track.videoId);
        showToast(has ? t.toastRemovedFromLiked : t.toastAddedToLiked);
        return has ? prev.filter((x) => x !== track.videoId) : [...prev, track.videoId];
      });
    },
    [showToast, t]
  );

  const handleRemoveFromQueue = useCallback(
    (track: TrackItem) => {
      setQueue((prev) => prev.filter((t) => t.videoId !== track.videoId));
      showToast(t.toastRemovedFromQueue);
    },
    [showToast, t]
  );

  const handleCopyTrackLink = useCallback(
    (track: TrackItem) => {
      const url = `https://music.youtube.com/watch?v=${track.videoId}`;
      navigator.clipboard?.writeText(url).then(
        () => showToast(t.toastLinkCopied),
        () => showToast(t.toastLinkCopyFailed)
      );
    },
    [showToast, t]
  );

  const handleAddToExistingPlaylist = useCallback(
    async (playlist: PlaylistSummary, track: TrackItem) => {
      setAddPlTrack(null);
      if (playlist.local) {
        setLocalPlaylists((prev) =>
          prev.map((p) => {
            if (p.browseId !== playlist.browseId) return p;
            if (p.tracks.some((t) => t.videoId === track.videoId)) return p;
            return { ...p, tracks: [...p.tracks, track] };
          })
        );
        showToast(t.toastAddedToPlaylist(playlist.title));
        return;
      }
      try {
        await api.addToPlaylist(playlist.browseId, track.videoId);
        showToast(t.toastAddedToPlaylist(playlist.title));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '');
        showToast(msg || t.toastAddToPlaylistFailed(playlist.title));
      }
    },
    [showToast, t]
  );

  const handleToggleAutostart = useCallback(async () => {
    const next = !autostart;
    try {
      const saved = await api.setAutostart(next);
      setAutostart(saved);
      showToast(saved ? t.toastAutostartOn : t.toastAutostartOff);
    } catch {
      showToast(t.toastAutostartFailed);
    }
  }, [autostart, showToast, t]);

  const handleRefreshAll = useCallback(async () => {
    await loadAccountAndData();
    showToast(t.toastLibraryRefreshed);
  }, [loadAccountAndData, showToast, t]);

  const handleChangeLocale = useCallback(
    async (next: Locale) => {
      if (next === locale) return;
      setLocale(next);
      try {
        await api.setLocale(next);
        setExploreShelves([]);
        setActiveChipParams(null);
        await loadAccountAndData();
      } catch {
        // Feed refresh is best effort
      }
      showToast(TRANSLATIONS[next].toastLanguageChanged);
    },
    [loadAccountAndData, locale, setLocale, showToast]
  );

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (dropdownRef.current?.contains(target)) return;
      if (target?.closest('.yw-titlebar-menu, .yw-account-btn')) return;
      setMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const handleCreatePlaylistAndAdd = useCallback(
    (name: string, track: TrackItem) => {
      const id = `local-${Date.now()}`;
      setLocalPlaylists((prev) => [{ browseId: id, title: name, tracks: [track] }, ...prev]);
      setAddPlTrack(null);
      showToast(t.toastCreatedAndAdded(name));
    },
    [showToast, t]
  );

  const isLiked = Boolean(currentTrack && likedIds.includes(currentTrack.videoId));

  return (
    <div
      className={`yw-shell ${miniSidebar ? 'mini' : ''} ${expanded && currentTrack ? 'expanded' : ''}`}
      onContextMenu={(e) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
      }}
    >
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="auto"
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          setPositionSec(t);
          if ('mediaSession' in navigator && Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            try {
              navigator.mediaSession.setPositionState({
                duration: e.currentTarget.duration,
                position: Math.min(e.currentTarget.duration, t),
                playbackRate: 1,
              });
            } catch {
              // Ignore transient position sync errors
            }
          }
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDurationSec(d);
        }}
        onEnded={() => {
          if (playbackModeRef.current === 'audio') playNext();
        }}
        onPlay={() => {
          if (playbackModeRef.current === 'audio') setPlaying(true);
        }}
        onPause={() => {
          if (playbackModeRef.current === 'audio') setPlaying(false);
        }}
        onError={() => {
          if (playbackModeRef.current !== 'audio') return;
          setPlaying(false);
          setLoadingAudio(false);
          showToast(t.toastAudioLoadFailed);
        }}
      />

      {/* Unified Seamless Frosted Header */}
      <header className="yw-header-glass">
        <div className="yw-titlebar">
          <button
            className="yw-titlebar-menu"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label={t.menu}
          >
            ⋯
          </button>
          <div
            className="yw-titlebar-drag"
            onMouseDown={(e) => {
              if (e.button === 0 && e.detail === 1) {
                win.startDragging().catch(() => {});
              }
            }}
            onDoubleClick={() => win.toggleMaximize().catch(() => {})}
          />
          <div className="yw-win-controls">
            <button className="yw-win-btn" onClick={() => win.minimize().catch(() => {})} aria-label={t.minimize}>
              <Minus size={14} strokeWidth={1.75} />
            </button>
            <button className="yw-win-btn" onClick={() => win.toggleMaximize().catch(() => {})} aria-label={t.maximize}>
              <Square size={11} strokeWidth={1.75} />
            </button>
            <button className="yw-win-btn close" onClick={() => win.close().catch(() => {})} aria-label={t.close}>
              <X size={14} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="yw-topbar">
          <div className="yw-topbar-left">
            <button
              className="yw-icon-btn"
              onClick={() => setMiniSidebar((m) => !m)}
              aria-label={t.toggleSidebar}
            >
              <Menu size={20} />
            </button>
            <div className="yw-brand" onClick={() => navigateTo({ view: 'home' })}>
              <span className="yw-brand-mark" aria-hidden="true">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M3.5 12C6 7 9.5 7 12 12C14.5 17 18 17 20.5 12"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    opacity="0.36"
                  />
                  <path
                    d="M3.5 12C6 18 9.5 18 12 12C14.5 6 18 6 20.5 12"
                    stroke="currentColor"
                    strokeWidth="2.15"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              <span className="yw-brand-name">
                <span className="yw-brand-strong">YTM</span>
                <span className="yw-brand-light">Wave</span>
              </span>
            </div>
          </div>

          <form
            className="yw-search-wrap"
            onSubmit={(e) => {
              e.preventDefault();
              if (searchQuery.trim()) navigateTo({ view: 'search', query: searchQuery.trim() });
            }}
          >
            <Search size={16} opacity={0.6} />
            <input
              ref={searchInputRef}
              className="yw-search-input"
              placeholder={t.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </form>

          <div className="yw-topbar-right">
            <button
              className="yw-hist-btn"
              onClick={handleRefreshAll}
              disabled={loadingView}
              aria-label={t.refreshLibrary}
              title={t.refreshLibraryTitle}
            >
              <RotateCw size={15} className={loadingView ? 'yw-spin' : ''} />
            </button>
            <button
              className="yw-hist-btn"
              disabled={histIdx <= 0}
              onClick={() => {
                const next = histIdx - 1;
                setHistIdx(next);
                navigateTo(history[next], false);
              }}
              aria-label={t.back}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              className="yw-hist-btn"
              disabled={histIdx >= history.length - 1}
              onClick={() => {
                const next = histIdx + 1;
                setHistIdx(next);
                navigateTo(history[next], false);
              }}
              aria-label={t.forward}
            >
              <ChevronRight size={18} />
            </button>

            {account.loggedIn && !account.sessionExpired ? (
              <button
                className="yw-account-btn"
                onClick={() => setMenuOpen((o) => !o)}
                title={account.handle || account.name}
              >
                {account.avatar ? (
                  <img className="yw-account-avatar" src={account.avatar} alt="" />
                ) : (
                  <User size={15} />
                )}
                <span>{account.name || t.accountFallback}</span>
              </button>
            ) : account.loggedIn && account.sessionExpired ? (
              <button
                className="yw-account-btn reconnect"
                onClick={() =>
                  api.openLoginWindow().catch(() => showToast(t.toastLoginOpenFailed))
                }
                title={t.reconnectTitle}
              >
                <RotateCw size={14} />
                <span>{t.reconnect}</span>
              </button>
            ) : (
              <button
                className="yw-account-btn guest"
                onClick={() =>
                  api.openLoginWindow().catch(() => showToast(t.toastLoginOpenFailed))
                }
              >
                {t.signIn}
              </button>
            )}
          </div>
        </div>
      </header>

      {menuOpen && (
        <div ref={dropdownRef} className="yw-dropdown">
          <button
            className="yw-nav-item"
            onClick={() => {
              setMenuOpen(false);
              handleRefreshAll();
            }}
          >
            <RotateCw size={15} />
            <span>{t.refreshLibrary}</span>
          </button>
          <button
            className="yw-nav-item"
            onClick={() => {
              setMenuOpen(false);
              setNewPlModal(true);
            }}
          >
            <Plus size={15} />
            <span>{t.newPlaylist}</span>
          </button>
          <div className="yw-ctx-sep" />
          <div className="yw-lang-row">
            <span>{t.languageLabel}</span>
            <div className="yw-lang-seg" role="group" aria-label={t.languageLabel}>
              <button
                className={`yw-lang-btn ${locale === 'en' ? 'active' : ''}`}
                onClick={() => handleChangeLocale('en')}
              >
                EN
              </button>
              <button
                className={`yw-lang-btn ${locale === 'es' ? 'active' : ''}`}
                onClick={() => handleChangeLocale('es')}
              >
                ES
              </button>
            </div>
          </div>
          <button
            className="yw-dropdown-toggle"
            role="switch"
            aria-checked={autostart}
            onClick={handleToggleAutostart}
          >
            <span>{t.autostartLabel}</span>
            <span className={`yw-switch ${autostart ? 'on' : ''}`}>
              <span className="yw-switch-thumb" />
            </span>
          </button>
          <div className="yw-ctx-sep" />
          {account.loggedIn && !account.sessionExpired ? (
            <button
              className="yw-nav-item"
              onClick={async () => {
                setMenuOpen(false);
                await api.signOut();
              }}
            >
              <LogOut size={16} />
              <span>{t.signOut}</span>
            </button>
          ) : (
            <button
              className="yw-nav-item"
              onClick={() => {
                setMenuOpen(false);
                api.openLoginWindow().catch(() => showToast(t.toastLoginOpenFailed));
              }}
            >
              <User size={16} />
              <span>{account.sessionExpired ? t.reconnectAccount : t.signIn}</span>
            </button>
          )}
          <div className="yw-ctx-sep" />
          <button
            className="yw-nav-item"
            onClick={() => {
              setMenuOpen(false);
              api.quitApp().catch(() => {});
            }}
          >
            <X size={16} />
            <span>{t.quitApp}</span>
          </button>
        </div>
      )}

      {newPlModal && (
        <div className="yw-modal-backdrop" onClick={() => setNewPlModal(false)}>
          <div className="yw-modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 700 }}>{t.newPlaylist}</h3>
            <input
              className="yw-modal-input"
              placeholder={t.newPlaylistPlaceholder}
              value={newPlName}
              onChange={(e) => setNewPlName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreatePlaylist();
              }}
              autoFocus
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="yw-save-pill" onClick={() => setNewPlModal(false)}>
                {t.cancel}
              </button>
              <button className="yw-primary-btn" style={{ marginTop: 0, height: 34 }} onClick={handleCreatePlaylist}>
                {t.create}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="yw-body">
        <Sidebar
          mini={miniSidebar}
          activeView={view}
          activePlaylistId={activePlaylist?.browseId ?? null}
          playlists={allPlaylists}
          onSelectView={(v) => {
            setActiveChipParams(null);
            navigateTo({ view: v });
          }}
          onSelectPlaylist={(id) => navigateTo({ view: 'playlist', playlistId: id })}
          onCreatePlaylist={() => setNewPlModal(true)}
        />

        <main className="yw-scroll">
          {view === 'home' && (
            <ShelvesView
              shelves={homeShelves}
              chips={homeChips}
              loading={loadingView}
              activeChipParams={activeChipParams}
              onSelectChip={handleSelectChip}
              onSelectCard={handleSelectCard}
              onOpenCardMenu={(track, x, y) => setCtxMenu({ track, x, y })}
            />
          )}
          {view === 'explore' && (
            <ShelvesView
              shelves={exploreShelves}
              loading={loadingView}
              onSelectCard={handleSelectCard}
              onOpenCardMenu={(track, x, y) => setCtxMenu({ track, x, y })}
            />
          )}
          {view === 'search' && (
            <TrackListView
              tracks={searchResults}
              currentId={currentTrack?.videoId}
              loading={loadingView}
              onPlayTrack={(tItem, list) => playTrack(tItem, list, t.searchContext(searchQuery))}
              onOpenTrackMenu={(track, list, x, y) =>
                setCtxMenu({ track, list, contextLabel: t.searchContext(searchQuery), x, y })
              }
            />
          )}
          {view === 'playlist' && (
            <TrackListView
              tracks={activePlaylist?.tracks ?? []}
              header={activePlaylist}
              currentId={currentTrack?.videoId}
              loading={loadingView}
              onPlayTrack={(tItem, list) => playTrack(tItem, list, activePlaylist?.title || t.playlistFallback)}
              onPlayAll={() => {
                const first = activePlaylist?.tracks[0];
                if (first && activePlaylist) {
                  playTrack(first, activePlaylist.tracks, activePlaylist.title || t.playlistFallback);
                }
              }}
              onOpenTrackMenu={(track, list, x, y) =>
                setCtxMenu({ track, list, contextLabel: activePlaylist?.title || t.playlistFallback, x, y })
              }
            />
          )}
        </main>
      </div>

      {currentTrack && (
        <NowPlayingView
          open={expanded}
          track={currentTrack}
          contextLabel={contextLabel}
          queue={queue}
          queueEpoch={queueEpoch}
          loadingMoreQueue={loadingMoreQueue}
          lyrics={lyrics}
          positionSec={positionSec}
          durationSec={durationSec}
          playing={playing && !loadingAudio}
          palette={palette}
          audioRef={audioRef}
          getPositionSec={getPositionSec}
          vocalFrameRef={vocalFrameRef}
          onPlayTrack={(t) => playTrack(t, queue, contextLabel)}
          onLoadMoreQueue={extendQueue}
          onSeekSec={seekToSec}
          onSaveQueue={handleSaveQueueAsPlaylist}
          onOpenTrackMenu={(track, x, y, fromQueue) =>
            setCtxMenu({ track, list: queue, contextLabel, fromQueue, x, y })
          }
        />
      )}

      <PlayerBar
        track={currentTrack}
        playing={playing}
        loading={loadingAudio}
        positionSec={positionSec}
        durationSec={durationSec}
        volume={volume}
        muted={muted}
        repeat={repeat}
        shuffle={shuffle}
        liked={isLiked}
        palette={palette}
        expanded={expanded}
        audioRef={audioRef}
        getPositionSec={getPositionSec}
        vocalFrameRef={vocalFrameRef}
        onTogglePlay={togglePlay}
        onPrev={playPrev}
        onNext={playNext}
        onSeekRatio={(ratio) => {
          if (durationSec <= 0) return;
          seekToSec(Math.max(0, Math.min(durationSec, ratio * durationSec)));
        }}
        onVolumeChange={(v) => {
          setMuted(false);
          setVolume(v);
        }}
        onToggleMute={() => setMuted((m) => !m)}
        onToggleRepeat={() =>
          setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        onToggleShuffle={() => setShuffle((s) => !s)}
        onToggleLike={() => {
          if (!currentTrack) return;
          setLikedIds((prev) =>
            prev.includes(currentTrack.videoId)
              ? prev.filter((x) => x !== currentTrack.videoId)
              : [...prev, currentTrack.videoId]
          );
        }}
        onToggleExpand={() => {
          if (currentTrack) setExpanded((e) => !e);
        }}
        onOpenTrackMenu={(track, x, y) =>
          setCtxMenu({ track, list: queue, contextLabel, x, y })
        }
      />

      {ctxMenu && (
        <TrackContextMenu
          menu={ctxMenu}
          liked={likedIds.includes(ctxMenu.track.videoId)}
          onClose={() => setCtxMenu(null)}
          onPlayNow={(t, list, ctx) => playTrack(t, list, ctx)}
          onPlayNext={handlePlayNextInQueue}
          onAddToQueue={handleAddToQueue}
          onStartRadio={handleStartRadio}
          onToggleLike={handleToggleLikeTrack}
          onOpenAddToPlaylist={(t) => setAddPlTrack(t)}
          onRemoveFromQueue={handleRemoveFromQueue}
          onCopyLink={handleCopyTrackLink}
        />
      )}

      {addPlTrack && (
        <AddToPlaylistModal
          track={addPlTrack}
          playlists={allPlaylists}
          onClose={() => setAddPlTrack(null)}
          onAddToExisting={handleAddToExistingPlaylist}
          onCreateAndAdd={handleCreatePlaylistAndAdd}
        />
      )}

      {toast && <div className="yw-error-toast">{toast}</div>}
    </div>
  );
}
