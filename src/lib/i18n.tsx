import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from './api';

export type Locale = 'en' | 'es';

const LS_LOCALE = 'yw_locale_v1';

export interface Translations {
  // Header & navigation
  menu: string;
  minimize: string;
  maximize: string;
  close: string;
  toggleSidebar: string;
  searchPlaceholder: string;
  refreshLibrary: string;
  refreshLibraryTitle: string;
  back: string;
  forward: string;
  accountFallback: string;
  reconnect: string;
  reconnectTitle: string;
  signIn: string;
  signOut: string;
  reconnectAccount: string;
  quitApp: string;
  autostartLabel: string;
  languageLabel: string;

  // Sidebar
  home: string;
  explore: string;
  library: string;
  newPlaylist: string;
  likedMusic: string;
  autoPlaylist: string;
  songsCount: (count: number) => string;

  // Views & shelves
  all: string;
  previous: string;
  next: string;
  options: string;
  loadingMusic: string;
  emptyShelves: string;
  loadingSongs: string;
  playlistFallback: string;
  play: string;
  noSongs: string;

  // Player bar
  seekProgress: string;
  pause: string;
  like: string;
  dislike: string;
  moreOptions: string;
  nothingPlaying: string;
  pickSongPrompt: string;
  volume: string;
  mute: string;
  repeat: string;
  repeatOne: string;
  repeatAll: string;
  repeatOff: string;
  shuffle: string;
  expandPlayer: string;
  collapsePlayer: string;

  // Now playing & lyrics
  songTab: string;
  videoTab: string;
  upNext: string;
  lyrics: string;
  related: string;
  playingFrom: string;
  save: string;
  emptyQueue: string;
  loadingMoreQueue: string;
  emptyRelated: string;
  noLyricsTitle: string;
  noLyricsSub: string;
  unsyncedLyrics: string;
  resync: string;

  // Context menu & modals
  songFallback: string;
  playNow: string;
  playNext: string;
  addToQueue: string;
  startRadio: string;
  addToPlaylist: string;
  removeFromLiked: string;
  addToLiked: string;
  removeFromQueue: string;
  copyLink: string;
  newPlaylistPlaceholder: string;
  newPlaylistShortPlaceholder: string;
  create: string;
  cancel: string;
  emptyPlaylistsModal: string;
  localLabel: string;

  // Labels & toasts
  localPlaylistSubtitle: (count: number) => string;
  searchContext: (query: string) => string;
  radioContext: (title: string) => string;
  toastSessionExpired: string;
  toastLoadHomeFailed: string;
  toastLoginOpenFailed: string;
  toastPlayError: (detail?: string) => string;
  toastAudioLoadFailed: string;
  toastPlaylistOpenFailed: string;
  toastSearchFailed: string;
  toastFilterFailed: string;
  toastPlaylistCreated: (name: string) => string;
  toastQueueSaved: (name: string) => string;
  toastPlayingNext: (title: string) => string;
  toastAddedToQueue: (title: string) => string;
  toastRemovedFromLiked: string;
  toastAddedToLiked: string;
  toastRemovedFromQueue: string;
  toastLinkCopied: string;
  toastLinkCopyFailed: string;
  toastAddedToPlaylist: (title: string) => string;
  toastAddToPlaylistFailed: (title: string) => string;
  toastAutostartOn: string;
  toastAutostartOff: string;
  toastAutostartFailed: string;
  toastLibraryRefreshed: string;
  toastCreatedAndAdded: (name: string) => string;
  toastLanguageChanged: string;
}

const EN: Translations = {
  menu: 'Menu',
  minimize: 'Minimize',
  maximize: 'Maximize',
  close: 'Close',
  toggleSidebar: 'Toggle sidebar',
  searchPlaceholder: 'Search songs, albums, artists or podcasts',
  refreshLibrary: 'Refresh library',
  refreshLibraryTitle: 'Reload home feed and library',
  back: 'Back',
  forward: 'Forward',
  accountFallback: 'Account',
  reconnect: 'Reconnect',
  reconnectTitle: 'Your session expired; sign in again to restore your feed and playlists',
  signIn: 'Sign in',
  signOut: 'Sign out',
  reconnectAccount: 'Reconnect account',
  quitApp: 'Quit YTMWave',
  autostartLabel: 'Launch at Windows startup',
  languageLabel: 'Language',

  home: 'Home',
  explore: 'Explore',
  library: 'Library',
  newPlaylist: 'New playlist',
  likedMusic: 'Liked Music',
  autoPlaylist: 'Auto-generated playlist',
  songsCount: (count) => `${count} ${count === 1 ? 'song' : 'songs'}`,

  all: 'All',
  previous: 'Previous',
  next: 'Next',
  options: 'Options',
  loadingMusic: 'Loading your music…',
  emptyShelves: 'No items found. Sign in or try searching.',
  loadingSongs: 'Loading songs…',
  playlistFallback: 'Playlist',
  play: 'Play',
  noSongs: 'No songs to display.',

  seekProgress: 'Playback progress',
  pause: 'Pause',
  like: 'Like',
  dislike: 'Dislike',
  moreOptions: 'More options',
  nothingPlaying: 'Nothing playing',
  pickSongPrompt: 'Pick a song to get started',
  volume: 'Volume',
  mute: 'Mute',
  repeat: 'Repeat',
  repeatOne: 'Repeat one',
  repeatAll: 'Repeat all',
  repeatOff: 'Repeat off',
  shuffle: 'Shuffle',
  expandPlayer: 'Expand player',
  collapsePlayer: 'Collapse player',

  songTab: 'Song',
  videoTab: 'Video',
  upNext: 'UP NEXT',
  lyrics: 'LYRICS',
  related: 'RELATED',
  playingFrom: 'Playing from',
  save: 'Save',
  emptyQueue: 'No songs in the queue yet.',
  loadingMoreQueue: 'Loading more songs…',
  emptyRelated: 'Play a song to see related tracks.',
  noLyricsTitle: 'No lyrics available',
  noLyricsSub: "We couldn't find lyrics for this song yet.",
  unsyncedLyrics: 'Unsynced lyrics',
  resync: 'Sync',

  songFallback: 'Song',
  playNow: 'Play now',
  playNext: 'Play next',
  addToQueue: 'Add to queue',
  startRadio: 'Start radio',
  addToPlaylist: 'Add to playlist…',
  removeFromLiked: 'Remove from Liked',
  addToLiked: 'Add to Liked',
  removeFromQueue: 'Remove from queue',
  copyLink: 'Copy link',
  newPlaylistPlaceholder: 'Playlist name',
  newPlaylistShortPlaceholder: 'New playlist…',
  create: 'Create',
  cancel: 'Cancel',
  emptyPlaylistsModal: 'Create a playlist above to save this song.',
  localLabel: 'Local',

  localPlaylistSubtitle: (count) => `Local playlist · ${count} ${count === 1 ? 'song' : 'songs'}`,
  searchContext: (query) => `Search: ${query}`,
  radioContext: (title) => `${title} Radio`,
  toastSessionExpired: 'Your session expired — click "Reconnect" to restore your feed',
  toastLoadHomeFailed: 'Could not load the home feed',
  toastLoginOpenFailed: 'Could not open sign-in window',
  toastPlayError: (detail) => (detail ? `Playback error: ${detail}` : 'Could not play this song'),
  toastAudioLoadFailed: 'Could not load audio for this song',
  toastPlaylistOpenFailed: 'Could not open playlist',
  toastSearchFailed: 'Error searching songs',
  toastFilterFailed: 'Could not filter home feed',
  toastPlaylistCreated: (name) => `Playlist "${name}" created`,
  toastQueueSaved: (name) => `Queue saved to "${name}"`,
  toastPlayingNext: (title) => `"${title}" will play next`,
  toastAddedToQueue: (title) => `"${title}" added to queue`,
  toastRemovedFromLiked: 'Removed from Liked',
  toastAddedToLiked: 'Added to Liked',
  toastRemovedFromQueue: 'Removed from queue',
  toastLinkCopied: 'Link copied',
  toastLinkCopyFailed: 'Could not copy link',
  toastAddedToPlaylist: (title) => `Added to "${title}"`,
  toastAddToPlaylistFailed: (title) => `Could not add to "${title}"`,
  toastAutostartOn: 'Will launch at Windows startup',
  toastAutostartOff: 'Startup launch disabled',
  toastAutostartFailed: 'Could not update startup setting',
  toastLibraryRefreshed: 'Library refreshed',
  toastCreatedAndAdded: (name) => `Created "${name}" and added song`,
  toastLanguageChanged: 'Language switched to English',
};

const ES: Translations = {
  menu: 'Menú',
  minimize: 'Minimizar',
  maximize: 'Maximizar',
  close: 'Cerrar',
  toggleSidebar: 'Menú lateral',
  searchPlaceholder: 'Buscar canciones, álbumes, artistas o podcasts',
  refreshLibrary: 'Recargar biblioteca',
  refreshLibraryTitle: 'Recargar inicio y biblioteca',
  back: 'Atrás',
  forward: 'Adelante',
  accountFallback: 'Cuenta',
  reconnect: 'Reconectar',
  reconnectTitle: 'Tu sesión caducó; vuelve a iniciar sesión para recuperar tu feed y playlists',
  signIn: 'Iniciar sesión',
  signOut: 'Cerrar sesión',
  reconnectAccount: 'Reconectar cuenta',
  quitApp: 'Salir de YTMWave',
  autostartLabel: 'Abrir al iniciar Windows',
  languageLabel: 'Idioma',

  home: 'Principal',
  explore: 'Explorar',
  library: 'Biblioteca',
  newPlaylist: 'Nueva playlist',
  likedMusic: 'Música que te gustó',
  autoPlaylist: 'Playlist autogenerada',
  songsCount: (count) => `${count} ${count === 1 ? 'canción' : 'canciones'}`,

  all: 'Todo',
  previous: 'Anterior',
  next: 'Siguiente',
  options: 'Opciones',
  loadingMusic: 'Cargando tu música…',
  emptyShelves: 'No se encontraron elementos. Inicia sesión o prueba el buscador.',
  loadingSongs: 'Cargando canciones…',
  playlistFallback: 'Playlist',
  play: 'Reproducir',
  noSongs: 'No hay canciones para mostrar.',

  seekProgress: 'Progreso de reproducción',
  pause: 'Pausar',
  like: 'Me gusta',
  dislike: 'No me gusta',
  moreOptions: 'Más opciones',
  nothingPlaying: 'Sin reproducción',
  pickSongPrompt: 'Elige una canción para empezar',
  volume: 'Volumen',
  mute: 'Silenciar',
  repeat: 'Repetir',
  repeatOne: 'Repetir una',
  repeatAll: 'Repetir todo',
  repeatOff: 'No repetir',
  shuffle: 'Aleatorio',
  expandPlayer: 'Expandir reproductor',
  collapsePlayer: 'Contraer reproductor',

  songTab: 'Canción',
  videoTab: 'Video',
  upNext: 'A CONTINUACIÓN',
  lyrics: 'LETRA',
  related: 'SIMILARES',
  playingFrom: 'Reproduciendo desde',
  save: 'Guardar',
  emptyQueue: 'No hay canciones en la cola todavía.',
  loadingMoreQueue: 'Cargando más canciones…',
  emptyRelated: 'Reproduce una canción para ver sugerencias.',
  noLyricsTitle: 'Sin letra disponible',
  noLyricsSub: 'No encontramos la letra de esta canción todavía.',
  unsyncedLyrics: 'Letra sin sincronizar',
  resync: 'Sincronizar',

  songFallback: 'Canción',
  playNow: 'Reproducir ahora',
  playNext: 'Reproducir a continuación',
  addToQueue: 'Agregar a la cola',
  startRadio: 'Iniciar radio',
  addToPlaylist: 'Agregar a playlist…',
  removeFromLiked: 'Quitar de Me gusta',
  addToLiked: 'Agregar a Me gusta',
  removeFromQueue: 'Quitar de la cola',
  copyLink: 'Copiar enlace',
  newPlaylistPlaceholder: 'Nombre de la playlist',
  newPlaylistShortPlaceholder: 'Nueva playlist…',
  create: 'Crear',
  cancel: 'Cancelar',
  emptyPlaylistsModal: 'Crea una playlist arriba para guardar esta canción.',
  localLabel: 'Local',

  localPlaylistSubtitle: (count) => `Playlist local · ${count} ${count === 1 ? 'canción' : 'canciones'}`,
  searchContext: (query) => `Búsqueda: ${query}`,
  radioContext: (title) => `Radio de ${title}`,
  toastSessionExpired: 'Tu sesión caducó — haz clic en "Reconectar" para recuperar tu feed',
  toastLoadHomeFailed: 'No se pudo cargar el inicio',
  toastLoginOpenFailed: 'No se pudo abrir inicio de sesión',
  toastPlayError: (detail) => (detail ? `Error de reproducción: ${detail}` : 'No se pudo reproducir esta canción'),
  toastAudioLoadFailed: 'No se pudo cargar el audio de esta canción',
  toastPlaylistOpenFailed: 'No se pudo abrir la playlist',
  toastSearchFailed: 'Error al buscar canciones',
  toastFilterFailed: 'No se pudo filtrar el inicio',
  toastPlaylistCreated: (name) => `Playlist "${name}" creada`,
  toastQueueSaved: (name) => `Cola guardada en "${name}"`,
  toastPlayingNext: (title) => `"${title}" sonará a continuación`,
  toastAddedToQueue: (title) => `"${title}" agregada a la cola`,
  toastRemovedFromLiked: 'Quitada de Me gusta',
  toastAddedToLiked: 'Agregada a Me gusta',
  toastRemovedFromQueue: 'Quitada de la cola',
  toastLinkCopied: 'Enlace copiado',
  toastLinkCopyFailed: 'No se pudo copiar el enlace',
  toastAddedToPlaylist: (title) => `Agregada a "${title}"`,
  toastAddToPlaylistFailed: (title) => `No se pudo agregar a "${title}"`,
  toastAutostartOn: 'Se abrirá al iniciar Windows',
  toastAutostartOff: 'Inicio automático desactivado',
  toastAutostartFailed: 'No se pudo actualizar el inicio automático',
  toastLibraryRefreshed: 'Biblioteca actualizada',
  toastCreatedAndAdded: (name) => `Creada "${name}" y canción agregada`,
  toastLanguageChanged: 'Idioma cambiado a español',
};

export const TRANSLATIONS: Record<Locale, Translations> = {
  en: EN,
  es: ES,
};

function readInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(LS_LOCALE);
    if (saved === 'es' || saved === 'en') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'en';
}

interface I18nContextValue {
  locale: Locale;
  t: Translations;
  setLocale: (next: Locale) => void;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  t: EN,
  setLocale: () => {},
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    api.setLocale(locale).catch(() => {});
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(LS_LOCALE, next);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const value = useMemo(
    () => ({
      locale,
      t: TRANSLATIONS[locale],
      setLocale,
    }),
    [locale, setLocale]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
