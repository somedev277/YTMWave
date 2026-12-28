use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::process::Command;
use tokio::sync::{Mutex, OnceCell, RwLock};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const STREAM_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const MAX_CACHE_FILES: usize = 120;
const AUDIO_EXTS: &[&str] = &["m4a", "webm", "opus", "mp3", "ogg"];

const PLAYER_HTML: &str = r#"<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="referrer" content="strict-origin-when-cross-origin" />
<link rel="preconnect" href="https://www.youtube.com" crossorigin />
<link rel="preconnect" href="https://music.youtube.com" />
<link rel="preconnect" href="https://s.ytimg.com" crossorigin />
<link rel="preconnect" href="https://i.ytimg.com" />
<style>html,body,#p{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}</style>
</head>
<body>
<div id="p"></div>
<script src="https://www.youtube.com/iframe_api"></script>
<script>
let player = null;
let ready = false;
let pending = null;
let currentId = '';
let lastReportedState = -99;
let desiredVol = 85;
let desiredMuted = false;
let appliedVol = -1;
let appliedMuted = null;

function syncVolume() {
  if (!ready || !player) return;
  try {
    if (appliedVol !== desiredVol) {
      player.setVolume(desiredVol);
      appliedVol = desiredVol;
    }
    if (appliedMuted !== desiredMuted) {
      if (desiredMuted) player.mute(); else player.unMute();
      appliedMuted = desiredMuted;
    }
  } catch {}
}

function report(extra) {
  const payload = Object.assign({
    videoId: currentId,
    state: player && ready && player.getPlayerState ? player.getPlayerState() : -1,
    currentTime: player && ready && player.getCurrentTime ? (player.getCurrentTime() || 0) : 0,
    duration: player && ready && player.getDuration ? (player.getDuration() || 0) : 0,
    error: 0
  }, extra || {});
  fetch('/player-event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).catch(() => {});
}

function sendMediaAction(action, value) {
  fetch('/player-event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaAction: action, value: value || 0 })
  }).catch(() => {});
}

function bindMediaSession() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler('play', function () { sendMediaAction('play'); });
    navigator.mediaSession.setActionHandler('pause', function () { sendMediaAction('pause'); });
    navigator.mediaSession.setActionHandler('stop', function () { sendMediaAction('pause'); });
    navigator.mediaSession.setActionHandler('nexttrack', function () { sendMediaAction('next'); });
    navigator.mediaSession.setActionHandler('previoustrack', function () { sendMediaAction('prev'); });
    navigator.mediaSession.setActionHandler('seekbackward', function (d) {
      sendMediaAction('seek-by', -(d && d.seekOffset ? d.seekOffset : 5));
    });
    navigator.mediaSession.setActionHandler('seekforward', function (d) {
      sendMediaAction('seek-by', d && d.seekOffset ? d.seekOffset : 5);
    });
    navigator.mediaSession.setActionHandler('seekto', function (d) {
      if (d && typeof d.seekTime === 'number') sendMediaAction('seek-to', d.seekTime);
    });
  } catch {}
}

window.__ytmwMeta = function (title, artist, album, artwork) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: String(title || ''),
      artist: String(artist || 'YTMWave'),
      album: String(album || 'YTMWave'),
      artwork: artwork ? [{ src: String(artwork), sizes: '512x512', type: 'image/jpeg' }] : []
    });
    bindMediaSession();
  } catch {}
};

window.onYouTubeIframeAPIReady = function () {
  bindMediaSession();
  player = new YT.Player('p', {
    width: '256',
    height: '144',
    playerVars: {
      autoplay: 1,
      controls: 0,
      disablekb: 1,
      playsinline: 1,
      iv_load_policy: 3,
      rel: 0,
      fs: 0,
      origin: location.origin
    },
    events: {
      onReady: function () {
        ready = true;
        syncVolume();
        report({ ready: true });
        if (pending) {
          const p = pending;
          pending = null;
          window.__ytmwLoad(p.id, p.vol);
        }
      },
      onStateChange: function (e) {
        lastReportedState = e.data;
        if ('mediaSession' in navigator) {
          try {
            if (e.data === 1) navigator.mediaSession.playbackState = 'playing';
            else if (e.data === 2 || e.data === 0) navigator.mediaSession.playbackState = 'paused';
          } catch {}
        }
        report({ state: e.data });
      },
      onError: function (e) {
        report({ error: e.data || 150, state: -1 });
      }
    }
  });
};

window.__ytmwLoad = function (id, vol) {
  currentId = String(id || '');
  lastReportedState = -99;
  if (typeof vol === 'number') desiredVol = Math.max(0, Math.min(100, Math.round(vol)));
  if (!ready || !player) {
    pending = { id: currentId, vol: desiredVol };
    return;
  }
  try {
    player.loadVideoById({
      videoId: currentId,
      startSeconds: 0,
      suggestedQuality: 'small'
    });
    syncVolume();
  } catch {
    report({ error: 150, state: -1 });
  }
};

window.__ytmwPlay = function () {
  if (ready && player) try { syncVolume(); player.playVideo(); } catch {}
};

window.__ytmwPause = function () {
  if (ready && player) try { player.pauseVideo(); } catch {}
};

window.__ytmwSeek = function (sec) {
  if (ready && player) try { player.seekTo(Math.max(0, Number(sec) || 0), true); report(); } catch {}
};

window.__ytmwSetVolume = function (vol, muted) {
  desiredVol = Math.max(0, Math.min(100, Math.round(Number(vol) || 0)));
  desiredMuted = Boolean(muted);
  syncVolume();
};

setInterval(function () {
  if (!ready || !player || !currentId) return;
  try {
    const st = player.getPlayerState();
    if (st === 1 || st === 3 || st !== lastReportedState) {
      lastReportedState = st;
      report({ state: st });
    }
  } catch {}
}, 80);
</script>
</body>
</html>"#;

#[derive(Clone)]
pub struct AudioResolver {
    http: reqwest::Client,
    cache_dir: PathBuf,
    locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
    file_cache: Arc<RwLock<HashMap<String, PathBuf>>>,
    proxy_port: Arc<OnceCell<u16>>,
    app_handle: Arc<RwLock<Option<AppHandle>>>,
}

impl Default for AudioResolver {
    fn default() -> Self {
        Self::new()
    }
}

impl AudioResolver {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent(STREAM_UA)
            .connect_timeout(Duration::from_secs(10))
            .build()
            .expect("audio http client");
        let cache_dir = std::env::temp_dir().join("ytmwave-cache");
        let _ = std::fs::create_dir_all(&cache_dir);
        let mut initial_cache = HashMap::new();
        if let Ok(entries) = std::fs::read_dir(&cache_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
                    continue;
                };
                if !AUDIO_EXTS.contains(&ext.to_ascii_lowercase().as_str()) {
                    continue;
                }
                let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
                if len <= 1024 {
                    continue;
                }
                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                    if Self::is_valid_video_id(stem) {
                        initial_cache.insert(stem.to_string(), p);
                    }
                }
            }
        }
        Self {
            http,
            cache_dir,
            locks: Arc::new(Mutex::new(HashMap::new())),
            file_cache: Arc::new(RwLock::new(initial_cache)),
            proxy_port: Arc::new(OnceCell::new()),
            app_handle: Arc::new(RwLock::new(None)),
        }
    }

    pub async fn set_app_handle(&self, handle: AppHandle) {
        *self.app_handle.write().await = Some(handle);
    }

    fn is_valid_video_id(vid: &str) -> bool {
        !vid.is_empty()
            && vid.len() <= 32
            && vid
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    }

    fn locate_yt_dlp() -> Option<PathBuf> {
        let mut candidates = Vec::new();
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let base = PathBuf::from(local);
            candidates.push(
                base.join("Microsoft")
                    .join("WinGet")
                    .join("Links")
                    .join("yt-dlp.exe"),
            );
            let pkgs = base.join("Microsoft").join("WinGet").join("Packages");
            if let Ok(entries) = std::fs::read_dir(&pkgs) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_lowercase();
                    if name.starts_with("yt-dlp.yt-dlp") {
                        candidates.push(entry.path().join("yt-dlp.exe"));
                    }
                }
            }
        }
        candidates.into_iter().find(|c| c.exists())
    }

    fn find_cached_file(&self, vid: &str) -> Option<PathBuf> {
        for ext in AUDIO_EXTS {
            let path = self.cache_dir.join(format!("{}.{}", vid, ext));
            if let Ok(meta) = std::fs::metadata(&path) {
                if meta.is_file() && meta.len() > 1024 {
                    return Some(path);
                }
            }
        }
        None
    }

    fn content_type_for_path(path: &Path) -> &'static str {
        match path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref()
        {
            Some("m4a") | Some("mp4") => "audio/mp4",
            Some("webm") => "audio/webm",
            Some("opus") | Some("ogg") => "audio/ogg",
            Some("mp3") => "audio/mpeg",
            _ => "application/octet-stream",
        }
    }

    fn prune_cache(&self) {
        let Ok(entries) = std::fs::read_dir(&self.cache_dir) else {
            return;
        };
        let mut files: Vec<(PathBuf, SystemTime)> = entries
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                if !p.is_file() {
                    return None;
                }
                let ext = p.extension()?.to_str()?.to_ascii_lowercase();
                if !AUDIO_EXTS.contains(&ext.as_str()) {
                    return None;
                }
                let modified = e.metadata().ok()?.modified().unwrap_or(SystemTime::UNIX_EPOCH);
                Some((p, modified))
            })
            .collect();

        if files.len() <= MAX_CACHE_FILES {
            return;
        }
        files.sort_by_key(|(_, t)| *t);
        let remove_count = files.len().saturating_sub(MAX_CACHE_FILES);
        for (path, _) in files.into_iter().take(remove_count) {
            let _ = std::fs::remove_file(path);
        }
    }

    async fn track_lock(&self, vid: &str) -> Arc<Mutex<()>> {
        let mut map = self.locks.lock().await;
        map.entry(vid.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    async fn ensure_proxy(&self) -> Result<u16, String> {
        let me = self.clone();
        self.proxy_port
            .get_or_try_init(|| async move {
                let listener = TcpListener::bind("127.0.0.1:0")
                    .await
                    .map_err(|e| format!("Proxy bind error: {}", e))?;
                let port = listener
                    .local_addr()
                    .map_err(|e| format!("Proxy addr error: {}", e))?
                    .port();

                tokio::spawn(async move {
                    loop {
                        match listener.accept().await {
                            Ok((socket, _)) => {
                                let _ = socket.set_nodelay(true);
                                let resolver = me.clone();
                                tokio::spawn(async move {
                                    let _ = handle_proxy_client(socket, resolver).await;
                                });
                            }
                            Err(_) => {
                                tokio::time::sleep(Duration::from_millis(50)).await;
                            }
                        }
                    }
                });

                Ok::<u16, String>(port)
            })
            .await
            .copied()
    }

    pub async fn ensure_audio_file(&self, video_id: &str) -> Result<PathBuf, String> {
        let vid = video_id.trim();
        if !Self::is_valid_video_id(vid) {
            return Err("Invalid video id".to_string());
        }

        if let Some(cached) = self.file_cache.read().await.get(vid).cloned() {
            if cached.exists() {
                return Ok(cached);
            }
        }

        if let Some(existing) = self.find_cached_file(vid) {
            self.file_cache
                .write()
                .await
                .insert(vid.to_string(), existing.clone());
            return Ok(existing);
        }

        let lock = self.track_lock(vid).await;
        let _guard = lock.lock().await;

        if let Some(existing) = self.find_cached_file(vid) {
            self.file_cache
                .write()
                .await
                .insert(vid.to_string(), existing.clone());
            return Ok(existing);
        }

        let _ = std::fs::create_dir_all(&self.cache_dir);
        let output_tpl = self.cache_dir.join(format!("{}.%(ext)s", vid));
        let bin = Self::locate_yt_dlp().unwrap_or_else(|| PathBuf::from("yt-dlp"));
        let target = format!("https://music.youtube.com/watch?v={}", vid);

        let mut cmd = Command::new(bin);
        cmd.args([
            "-f",
            "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
            "--no-warnings",
            "--no-playlist",
            "--no-part",
            "-o",
            &output_tpl.to_string_lossy(),
            &target,
        ]);
        #[cfg(windows)]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let output = cmd
            .output()
            .await
            .map_err(|e| format!("Audio resolver error: {}", e))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            let msg = err.trim();
            return Err(if msg.is_empty() {
                "Could not fetch audio stream".to_string()
            } else {
                msg.lines().last().unwrap_or(msg).to_string()
            });
        }

        let saved = self
            .find_cached_file(vid)
            .ok_or_else(|| "Audio file was not created".to_string())?;

        self.file_cache
            .write()
            .await
            .insert(vid.to_string(), saved.clone());
        self.prune_cache();

        Ok(saved)
    }

    pub async fn resolve_audio_url(&self, video_id: &str) -> Result<String, String> {
        let vid = video_id.trim();
        let port = self.ensure_proxy().await?;
        let _ = self.ensure_audio_file(vid).await?;
        Ok(format!(
            "http://127.0.0.1:{}/stream?id={}",
            port,
            urlencoding::encode(vid)
        ))
    }

    pub async fn get_proxy_base(&self) -> Result<String, String> {
        let port = self.ensure_proxy().await?;
        Ok(format!("http://127.0.0.1:{}", port))
    }
}

fn parse_byte_range(header: &str, total: u64) -> Option<(u64, u64)> {
    let spec = header.strip_prefix("bytes=")?.trim();
    if spec.contains(',') {
        return None;
    }
    let (start_s, end_s) = spec.split_once('-')?;
    if total == 0 {
        return None;
    }
    if start_s.is_empty() {
        let suffix: u64 = end_s.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start: u64 = start_s.trim().parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.trim().is_empty() {
        total - 1
    } else {
        end_s.trim().parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

async fn handle_proxy_client(mut socket: TcpStream, resolver: AudioResolver) -> Result<(), String> {
    let mut buf = vec![0u8; 8192];
    let n = socket.read(&mut buf).await.map_err(|e| e.to_string())?;
    if n == 0 {
        return Ok(());
    }
    let req_text = String::from_utf8_lossy(&buf[..n]);
    let mut lines = req_text.lines();
    let Some(first_line) = lines.next() else {
        return Ok(());
    };
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let path = parts.next().unwrap_or("/");

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Range, Content-Type\r\nAccess-Control-Allow-Methods: GET, POST, HEAD, OPTIONS\r\nConnection: close\r\n\r\n";
        let _ = socket.write_all(resp.as_bytes()).await;
        return Ok(());
    }

    if path.starts_with("/player.html") {
        let body = PLAYER_HTML.as_bytes();
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
            body.len()
        );
        socket.write_all(head.as_bytes()).await.map_err(|e| e.to_string())?;
        if method != "HEAD" {
            socket.write_all(body).await.map_err(|e| e.to_string())?;
        }
        let _ = socket.flush().await;
        return Ok(());
    }

    if path.starts_with("/player-event") && method == "POST" {
        let body_start = req_text.find("\r\n\r\n").map(|i| i + 4).unwrap_or(n);
        let content_len = req_text
            .lines()
            .find_map(|l| {
                let low = l.to_ascii_lowercase();
                if low.starts_with("content-length:") {
                    low[15..].trim().parse::<usize>().ok()
                } else {
                    None
                }
            })
            .unwrap_or(0);
        let mut body_bytes = buf[body_start..n].to_vec();
        while body_bytes.len() < content_len {
            let mut extra = vec![0u8; 4096];
            match socket.read(&mut extra).await {
                Ok(0) => break,
                Ok(m) => body_bytes.extend_from_slice(&extra[..m]),
                Err(_) => break,
            }
        }
        if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&body_bytes) {
            if let Some(app) = resolver.app_handle.read().await.clone() {
                if let Some(action) = json.get("mediaAction").and_then(|v| v.as_str()) {
                    match action {
                        "play" | "pause" | "toggle-play" | "next" | "prev" => {
                            let _ = app.emit("tray-action", action);
                        }
                        "seek-by" | "seek-to" => {
                            let val = json.get("value").and_then(|v| v.as_f64()).unwrap_or(0.0);
                            let _ = app.emit(
                                "media-seek",
                                serde_json::json!({ "mode": action, "value": val }),
                            );
                        }
                        _ => {}
                    }
                } else {
                    let _ = app.emit("yt-player-state", json);
                }
            }
        }
        let _ = socket
            .write_all(b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n")
            .await;
        let _ = socket.flush().await;
        return Ok(());
    }

    if path.starts_with("/thumb") {
        let img_url = path
            .split('?')
            .nth(1)
            .and_then(|q| {
                q.split('&').find_map(|kv| {
                    let mut p = kv.splitn(2, '=');
                    if p.next()? == "url" {
                        urlencoding::decode(p.next()?).ok().map(|s| s.into_owned())
                    } else {
                        None
                    }
                })
            })
            .unwrap_or_default();

        if !img_url.starts_with("https://") && !img_url.starts_with("http://") {
            let _ = socket
                .write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await;
            return Ok(());
        }
        let upstream = send_upstream(&resolver.http, &img_url, method == "HEAD").await?;
        let ct = upstream
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("image/jpeg")
            .to_string();
        let bytes = upstream.bytes().await.map_err(|e| e.to_string())?;
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: max-age=3600\r\nConnection: close\r\n\r\n",
            ct,
            bytes.len()
        );
        socket
            .write_all(head.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        if method != "HEAD" {
            socket.write_all(&bytes).await.map_err(|e| e.to_string())?;
        }
        let _ = socket.flush().await;
        return Ok(());
    }

    let video_id = path
        .split('?')
        .nth(1)
        .and_then(|q| {
            q.split('&').find_map(|kv| {
                let mut p = kv.splitn(2, '=');
                let k = p.next()?;
                let v = p.next()?;
                if k == "id" {
                    urlencoding::decode(v).ok().map(|s| s.into_owned())
                } else {
                    None
                }
            })
        })
        .unwrap_or_default();

    if !AudioResolver::is_valid_video_id(&video_id) {
        let _ = socket
            .write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
        return Ok(());
    }

    let range_header = lines.find_map(|line| {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("range:") {
            Some(line[6..].trim().to_string())
        } else {
            None
        }
    });

    let file_path = match resolver.ensure_audio_file(&video_id).await {
        Ok(p) => p,
        Err(msg) => {
            let body = msg.as_bytes();
            let head = format!(
                "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = socket.write_all(head.as_bytes()).await;
            if method != "HEAD" {
                let _ = socket.write_all(body).await;
            }
            let _ = socket.flush().await;
            return Ok(());
        }
    };

    let mut file = tokio::fs::File::open(&file_path)
        .await
        .map_err(|e| e.to_string())?;
    let total = file.metadata().await.map_err(|e| e.to_string())?.len();
    let content_type = AudioResolver::content_type_for_path(&file_path);

    let (status_line, start, length, content_range) = if let Some(rh) = range_header.as_deref() {
        match parse_byte_range(rh, total) {
            Some((s, e)) => (
                "HTTP/1.1 206 Partial Content",
                s,
                e - s + 1,
                Some(format!("bytes {}-{}/{}", s, e, total)),
            ),
            None => {
                let head = format!(
                    "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    total
                );
                let _ = socket.write_all(head.as_bytes()).await;
                return Ok(());
            }
        }
    } else {
        ("HTTP/1.1 200 OK", 0, total, None)
    };

    let mut head = format!(
        "{}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\nCache-Control: public, max-age=86400\r\nConnection: close\r\n",
        status_line, content_type, length
    );
    if let Some(cr) = content_range {
        head.push_str(&format!("Content-Range: {}\r\n", cr));
    }
    head.push_str("\r\n");

    socket
        .write_all(head.as_bytes())
        .await
        .map_err(|e| e.to_string())?;

    if method == "HEAD" {
        let _ = socket.flush().await;
        return Ok(());
    }

    if start > 0 {
        file.seek(SeekFrom::Start(start))
            .await
            .map_err(|e| e.to_string())?;
    }

    let mut remaining = length;
    let mut chunk = vec![0u8; 64 * 1024];
    while remaining > 0 {
        let to_read = (remaining as usize).min(chunk.len());
        let read_n = match file.read(&mut chunk[..to_read]).await {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => break,
        };
        if socket.write_all(&chunk[..read_n]).await.is_err() {
            break;
        }
        remaining -= read_n as u64;
    }

    let _ = socket.flush().await;
    Ok(())
}

async fn send_upstream(
    http: &reqwest::Client,
    url: &str,
    is_head: bool,
) -> Result<reqwest::Response, String> {
    let req = if is_head { http.head(url) } else { http.get(url) };
    req.send()
        .await
        .map_err(|e| format!("Upstream error: {}", e))
}
