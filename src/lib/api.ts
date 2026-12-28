import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  HomeFeed,
  LyricsResult,
  PlaylistDetail,
  PlaylistSummary,
  PublicAccount,
  TrackItem,
} from '../types';

export const api = {
  getAccount: () => invoke<PublicAccount>('get_account'),
  refreshAccount: () => invoke<PublicAccount>('refresh_account'),
  openLoginWindow: () => invoke<void>('open_login_window'),
  signOut: () => invoke<void>('sign_out'),
  getHome: (params?: string | null) => invoke<HomeFeed>('get_home', { params: params ?? null }),
  getExplore: () => invoke<HomeFeed>('get_explore'),
  getLibraryPlaylists: () => invoke<PlaylistSummary[]>('get_library_playlists'),
  getPlaylist: (browseId: string) => invoke<PlaylistDetail>('get_playlist', { browseId }),
  searchTracks: (query: string) => invoke<TrackItem[]>('search_tracks', { query }),
  getUpNext: (videoId: string, playlistId?: string | null) =>
    invoke<TrackItem[]>('get_up_next', { videoId, playlistId: playlistId ?? null }),
  getMoreUpNext: (videoId: string, existing: TrackItem[]) =>
    invoke<TrackItem[]>('get_more_up_next', { videoId, existing }),
  resolveAudio: (videoId: string) => invoke<string>('resolve_audio', { videoId }),
  getProxyBase: () => invoke<string>('get_proxy_base'),
  getLyrics: (title: string, artist: string, durationSec?: number) =>
    invoke<LyricsResult>('get_lyrics', {
      title,
      artist,
      durationSec: durationSec && durationSec > 0 ? Math.round(durationSec) : null,
    }),
  addToPlaylist: (playlistId: string, videoId: string) =>
    invoke<void>('add_to_playlist', { playlistId, videoId }),
  getAutostart: () => invoke<boolean>('get_autostart'),
  setAutostart: (enabled: boolean) => invoke<boolean>('set_autostart', { enabled }),
  setLocale: (locale: 'en' | 'es') => invoke<void>('set_locale', { locale }),
  ytPlay: (videoId: string, volume: number) => invoke<void>('yt_play', { videoId, volume }),
  ytResume: () => invoke<void>('yt_resume'),
  ytPause: () => invoke<void>('yt_pause'),
  ytSeek: (sec: number) => invoke<void>('yt_seek', { sec }),
  ytVolume: (volume: number, muted: boolean) => invoke<void>('yt_volume', { volume, muted }),
  ytMeta: (title: string, artist: string, album: string, artwork: string) =>
    invoke<void>('yt_meta', { title, artist, album, artwork }),
  quitApp: () => invoke<void>('quit_app'),
  onAuthChanged: (cb: (account: PublicAccount) => void) =>
    listen<PublicAccount>('auth-changed', (e) => cb(e.payload)),
  onTrayAction: (cb: (action: string) => void) =>
    listen<string>('tray-action', (e) => cb(e.payload)),
  onMediaSeek: (cb: (payload: { mode: 'seek-by' | 'seek-to'; value: number }) => void) =>
    listen<{ mode: 'seek-by' | 'seek-to'; value: number }>('media-seek', (e) => cb(e.payload)),
  onYtPlayerState: (
    cb: (state: {
      videoId?: string;
      state?: number;
      currentTime?: number;
      duration?: number;
      error?: number;
      ready?: boolean;
    }) => void
  ) => listen('yt-player-state', (e) => cb(e.payload as never)),
  onVoiceLevel: (cb: (frame: { l: number; p: number; b: [number, number, number, number, number] }) => void) =>
    listen('voice-level', (e) => cb(e.payload as never)),
};
