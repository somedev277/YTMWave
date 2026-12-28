export interface PublicAccount {
  loggedIn: boolean;
  name: string;
  handle: string;
  avatar: string;
  sessionExpired?: boolean;
}

export interface TrackItem {
  videoId: string;
  title: string;
  artist: string;
  album: string;
  thumbnail: string;
  duration: string;
  durationSec: number;
  playlistId?: string | null;
}

export interface BrowseCard {
  kind: 'song' | 'playlist' | string;
  id: string;
  title: string;
  subtitle: string;
  thumbnail: string;
  videoId?: string | null;
  browseId?: string | null;
  playlistId?: string | null;
  wide?: boolean;
}

export interface HomeChip {
  text: string;
  params: string;
}

export interface HomeShelf {
  title: string;
  numPerCol?: number;
  items: BrowseCard[];
}

export interface HomeFeed {
  chips: HomeChip[];
  shelves: HomeShelf[];
}

export interface PlaylistSummary {
  browseId: string;
  title: string;
  subtitle: string;
  thumbnail: string;
  local?: boolean;
}

export interface PlaylistDetail {
  browseId: string;
  title: string;
  subtitle: string;
  description: string;
  thumbnail: string;
  tracks: TrackItem[];
}

export interface LyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsResult {
  synced: boolean;
  lines: LyricLine[];
}

export interface AlbumPalette {
  primary: string;
  secondary: string;
  highlight: string;
  glow: string;
  rgb: [number, number, number];
}

export type ActiveView = 'home' | 'explore' | 'search' | 'playlist';

export type RepeatMode = 'off' | 'all' | 'one';

export interface HistoryEntry {
  view: ActiveView;
  playlistId?: string | null;
  query?: string;
}

export interface VocalFrame {
  level: number;
  presence: number;
  bands: [number, number, number, number, number];
}
