mod audio;
mod innertube;
mod lyrics;
mod voice;

use audio::AudioResolver;
use innertube::{HomeFeed, InnerTubeClient, PlaylistDetail, PlaylistSummary, PublicAccount, TrackItem};
use lyrics::{LyricsClient, LyricsResult};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use voice::VoiceMeterHandle;

const WEBVIEW_ARGS: &str = "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --autoplay-policy=no-user-gesture-required";

struct AppState {
    innertube: InnerTubeClient,
    audio: AudioResolver,
    lyrics: LyricsClient,
    voice: VoiceMeterHandle,
    allow_exit: AtomicBool,
    auth_refreshing: AtomicBool,
}

fn is_safe_video_id(vid: &str) -> bool {
    !vid.is_empty()
        && vid.len() <= 32
        && vid
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

async fn ensure_yt_player_window(app: &AppHandle, state: &AppState) -> Result<tauri::WebviewWindow, String> {
    if let Some(win) = app.get_webview_window("yt-player") {
        return Ok(win);
    }
    let base = state.audio.get_proxy_base().await?;
    let url: tauri::Url = format!("{}/player.html", base)
        .parse()
        .map_err(|e: url::ParseError| e.to_string())?;
    WebviewWindowBuilder::new(app, "yt-player", WebviewUrl::External(url))
        .title("YTMWave Audio")
        .inner_size(256.0, 144.0)
        .visible(false)
        .skip_taskbar(true)
        .decorations(false)
        .additional_browser_args(WEBVIEW_ARGS)
        .build()
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn yt_play(app: AppHandle, state: State<'_, AppState>, video_id: String, volume: f64) -> Result<(), String> {
    let vid = video_id.trim();
    if !is_safe_video_id(vid) {
        return Err("Invalid video id".to_string());
    }
    let win = ensure_yt_player_window(&app, &state).await?;
    let vol_pct = (volume.clamp(0.0, 1.0) * 100.0).round() as i32;
    win.eval(&format!("window.__ytmwLoad('{}', {});", vid, vol_pct))
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn yt_resume(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("yt-player") {
        let _ = win.eval("window.__ytmwPlay();");
    }
    Ok(())
}

#[tauri::command]
async fn yt_pause(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("yt-player") {
        let _ = win.eval("window.__ytmwPause();");
    }
    Ok(())
}

#[tauri::command]
async fn yt_seek(app: AppHandle, sec: f64) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("yt-player") {
        let clean = if sec.is_finite() && sec >= 0.0 { sec } else { 0.0 };
        let _ = win.eval(&format!("window.__ytmwSeek({:.3});", clean));
    }
    Ok(())
}

#[tauri::command]
async fn yt_volume(app: AppHandle, volume: f64, muted: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("yt-player") {
        let vol_pct = (volume.clamp(0.0, 1.0) * 100.0).round() as i32;
        let _ = win.eval(&format!(
            "window.__ytmwSetVolume({}, {});",
            vol_pct,
            if muted { "true" } else { "false" }
        ));
    }
    Ok(())
}

#[tauri::command]
async fn yt_meta(
    app: AppHandle,
    title: String,
    artist: String,
    album: String,
    artwork: String,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("yt-player") {
        let t = serde_json::to_string(&title).unwrap_or_else(|_| "\"\"".to_string());
        let a = serde_json::to_string(&artist).unwrap_or_else(|_| "\"\"".to_string());
        let al = serde_json::to_string(&album).unwrap_or_else(|_| "\"\"".to_string());
        let art = serde_json::to_string(&artwork).unwrap_or_else(|_| "\"\"".to_string());
        let _ = win.eval(&format!("window.__ytmwMeta({}, {}, {}, {});", t, a, al, art));
    }
    Ok(())
}

#[cfg(windows)]
fn start_media_hotkeys(app: AppHandle) {
    use std::ffi::c_void;

    const WM_HOTKEY: u32 = 0x0312;
    const MOD_NOREPEAT: u32 = 0x4000;
    const VK_MEDIA_NEXT_TRACK: u32 = 0xB0;
    const VK_MEDIA_PREV_TRACK: u32 = 0xB1;
    const VK_MEDIA_STOP: u32 = 0xB2;
    const VK_MEDIA_PLAY_PAUSE: u32 = 0xB3;

    const ID_NEXT: i32 = 1;
    const ID_PREV: i32 = 2;
    const ID_STOP: i32 = 3;
    const ID_TOGGLE: i32 = 4;

    #[repr(C)]
    #[derive(Default)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct Msg {
        hwnd: *mut c_void,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: Point,
    }

    extern "system" {
        fn RegisterHotKey(hwnd: *mut c_void, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: *mut c_void, id: i32) -> i32;
        fn GetMessageW(
            lp_msg: *mut Msg,
            hwnd: *mut c_void,
            w_msg_filter_min: u32,
            w_msg_filter_max: u32,
        ) -> i32;
    }

    std::thread::spawn(move || unsafe {
        let mut registered: Vec<i32> = Vec::new();
        for (id, vk) in [
            (ID_NEXT, VK_MEDIA_NEXT_TRACK),
            (ID_PREV, VK_MEDIA_PREV_TRACK),
            (ID_STOP, VK_MEDIA_STOP),
            (ID_TOGGLE, VK_MEDIA_PLAY_PAUSE),
        ] {
            if RegisterHotKey(std::ptr::null_mut(), id, MOD_NOREPEAT, vk) != 0 {
                registered.push(id);
            }
        }
        if registered.is_empty() {
            return;
        }

        let mut msg = Msg::default();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            if msg.message == WM_HOTKEY {
                let action = match msg.w_param as i32 {
                    ID_NEXT => Some("next"),
                    ID_PREV => Some("prev"),
                    ID_STOP => Some("pause"),
                    ID_TOGGLE => Some("toggle-play"),
                    _ => None,
                };
                if let Some(act) = action {
                    let _ = app.emit("tray-action", act);
                }
            }
        }

        for id in registered {
            let _ = UnregisterHotKey(std::ptr::null_mut(), id);
        }
    });
}

fn read_youtube_cookies(win: &tauri::WebviewWindow) -> Option<(String, String)> {
    let urls = [
        "https://music.youtube.com",
        "https://www.youtube.com",
        "https://youtube.com",
    ];
    let mut pairs: Vec<(String, String)> = Vec::new();
    for raw in urls {
        if let Ok(url) = raw.parse::<tauri::Url>() {
            if let Ok(cookies) = win.cookies_for_url(url) {
                for c in cookies {
                    let name = c.name().to_string();
                    if !pairs.iter().any(|(k, _)| k == &name) {
                        pairs.push((name, c.value().to_string()));
                    }
                }
            }
        }
    }
    let sapisid = pairs
        .iter()
        .find(|(k, v)| k == "SAPISID" && !v.is_empty())
        .or_else(|| pairs.iter().find(|(k, v)| k == "__Secure-3PAPISID" && !v.is_empty()))
        .map(|(_, v)| v.clone())?;
    let header = pairs
        .iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("; ");
    Some((header, sapisid))
}

async fn try_refresh_auth_from_webview(app: &AppHandle, open_hidden_if_needed: bool) -> bool {
    let Some(state) = app.try_state::<AppState>() else {
        return false;
    };
    let (logged_in, was_expired, current_header, _) = state.innertube.auth_snapshot().await;
    if !logged_in {
        return false;
    }
    if state.auth_refreshing.swap(true, Ordering::SeqCst) {
        for _ in 0..30 {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if !state.auth_refreshing.load(Ordering::SeqCst) {
                return !state.innertube.is_session_expired().await;
            }
        }
        return !state.innertube.is_session_expired().await;
    }

    struct RefreshGuard<'a>(&'a AtomicBool);
    impl Drop for RefreshGuard<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let _guard = RefreshGuard(&state.auth_refreshing);

    if let Some(main_win) = app.get_webview_window("main") {
        if let Some((header, sapisid)) = read_youtube_cookies(&main_win) {
            if header != current_header || was_expired {
                if state.innertube.verify_cookies_live(&header, &sapisid).await {
                    if let Ok((account, should_notify)) =
                        state.innertube.update_cookies_only(header, sapisid).await
                    {
                        if should_notify {
                            let _ = app.emit("auth-changed", account);
                        }
                    }
                    return true;
                }
            }
        }
    }

    if !open_hidden_if_needed || app.get_webview_window("yt-login").is_some() {
        return false;
    }

    let Ok(url) = "https://music.youtube.com/".parse::<tauri::Url>() else {
        return false;
    };
    let refresh_win = match WebviewWindowBuilder::new(app, "yt-refresh", WebviewUrl::External(url))
        .title("YTMWave Session")
        .inner_size(320.0, 240.0)
        .visible(false)
        .skip_taskbar(true)
        .decorations(false)
        .additional_browser_args(WEBVIEW_ARGS)
        .initialization_script(
            "try{HTMLMediaElement.prototype.play=function(){return Promise.resolve();};}catch(e){}",
        )
        .build()
    {
        Ok(w) => w,
        Err(_) => return false,
    };

    let mut refreshed = false;
    let mut last_checked = String::new();
    for attempt in 0..14 {
        tokio::time::sleep(Duration::from_millis(1000)).await;
        if app.get_webview_window("yt-refresh").is_none()
            || app.get_webview_window("yt-login").is_some()
        {
            break;
        }
        if let Some((header, sapisid)) = read_youtube_cookies(&refresh_win) {
            let cookies_changed = header != current_header;
            if !cookies_changed && attempt < 3 {
                continue;
            }
            if header == last_checked {
                continue;
            }
            last_checked = header.clone();
            if state.innertube.verify_cookies_live(&header, &sapisid).await {
                if let Ok((account, should_notify)) =
                    state.innertube.update_cookies_only(header, sapisid).await
                {
                    if should_notify {
                        let _ = app.emit("auth-changed", account);
                    }
                }
                refreshed = true;
                break;
            }
        }
    }

    let _ = refresh_win.close();
    refreshed
}

fn start_auth_keepalive(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(3)).await;
        loop {
            if let Some(state) = app.try_state::<AppState>() {
                let (logged_in, session_expired, _, _) = state.innertube.auth_snapshot().await;
                if logged_in {
                    if session_expired || !state.innertube.verify_current_session().await {
                        let _ = try_refresh_auth_from_webview(&app, true).await;
                    } else {
                        let _ = try_refresh_auth_from_webview(&app, false).await;
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(25 * 60)).await;
        }
    });
}

fn clear_google_webview_cookies(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let urls = [
        "https://music.youtube.com",
        "https://www.youtube.com",
        "https://youtube.com",
        "https://accounts.google.com",
    ];
    for raw in urls {
        if let Ok(url) = raw.parse::<tauri::Url>() {
            if let Ok(cookies) = win.cookies_for_url(url) {
                for cookie in cookies {
                    let _ = win.delete_cookie(cookie);
                }
            }
        }
    }
}

#[tauri::command]
async fn get_account(state: State<'_, AppState>) -> Result<PublicAccount, String> {
    Ok(state.innertube.public_account().await)
}

#[tauri::command]
async fn quit_app(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.voice.stop();
    state.allow_exit.store(true, Ordering::SeqCst);
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn refresh_account(app: AppHandle, state: State<'_, AppState>) -> Result<PublicAccount, String> {
    match state.innertube.refresh_account_profile().await {
        Ok(acc) if !acc.session_expired => Ok(acc),
        _ => {
            if try_refresh_auth_from_webview(&app, true).await {
                state.innertube.refresh_account_profile().await
            } else {
                Ok(state.innertube.public_account().await)
            }
        }
    }
}

#[tauri::command]
async fn sign_out(state: State<'_, AppState>, app: AppHandle) -> Result<(), String> {
    state.innertube.sign_out().await?;
    clear_google_webview_cookies(&app);
    let _ = app.emit("auth-changed", state.innertube.public_account().await);
    Ok(())
}

#[tauri::command]
async fn open_login_window(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("yt-login") {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    if let Some(refresh_win) = app.get_webview_window("yt-refresh") {
        let _ = refresh_win.close();
    }

    let hl = state.innertube.locale().await;
    let is_es = hl == "es";
    let login_url = format!(
        "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmusic.youtube.com%2F&hl={}",
        hl
    );
    let url: tauri::Url = login_url
        .parse()
        .map_err(|e: url::ParseError| e.to_string())?;

    let login_win = WebviewWindowBuilder::new(&app, "yt-login", WebviewUrl::External(url))
        .title(if is_es {
            "Iniciar sesión en YouTube Music"
        } else {
            "Sign in to YouTube Music"
        })
        .inner_size(520.0, 720.0)
        .center()
        .additional_browser_args(WEBVIEW_ARGS)
        .build()
        .map_err(|e| e.to_string())?;

    let app_handle = app.clone();
    tokio::spawn(async move {
        let mut last_checked = String::new();
        for _ in 0..300 {
            tokio::time::sleep(Duration::from_millis(900)).await;
            if app_handle.get_webview_window("yt-login").is_none() {
                break;
            }
            let on_music = login_win
                .url()
                .map(|u| u.host_str().unwrap_or("").contains("music.youtube.com"))
                .unwrap_or(false);
            if !on_music {
                continue;
            }
            if let Some((header, sapisid)) = read_youtube_cookies(&login_win) {
                if header == last_checked {
                    continue;
                }
                last_checked = header.clone();
                let st = app_handle.state::<AppState>();
                if st.innertube.verify_cookies_live(&header, &sapisid).await {
                    if let Ok(account) = st.innertube.set_cookies(header, sapisid).await {
                        let _ = app_handle.emit("auth-changed", account);
                    }
                    let _ = login_win.close();
                    break;
                }
            }
        }
    });

    Ok(())
}

#[tauri::command]
async fn get_home(app: AppHandle, state: State<'_, AppState>, params: Option<String>) -> Result<HomeFeed, String> {
    let feed = state.innertube.get_home_feed("FEmusic_home", params.as_deref(), 4).await;
    if state.innertube.is_session_expired().await && try_refresh_auth_from_webview(&app, true).await {
        return state.innertube.get_home_feed("FEmusic_home", params.as_deref(), 4).await;
    }
    feed
}

#[tauri::command]
async fn get_explore(state: State<'_, AppState>) -> Result<HomeFeed, String> {
    state.innertube.get_home_feed("FEmusic_explore", None, 2).await
}

#[tauri::command]
async fn get_library_playlists(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<PlaylistSummary>, String> {
    let playlists = state.innertube.get_library_playlists().await;
    if state.innertube.is_session_expired().await && try_refresh_auth_from_webview(&app, true).await {
        return state.innertube.get_library_playlists().await;
    }
    playlists
}

#[tauri::command]
async fn get_playlist(app: AppHandle, state: State<'_, AppState>, browse_id: String) -> Result<PlaylistDetail, String> {
    let detail = state.innertube.get_playlist(&browse_id).await;
    if state.innertube.is_session_expired().await && try_refresh_auth_from_webview(&app, true).await {
        return state.innertube.get_playlist(&browse_id).await;
    }
    detail
}

#[tauri::command]
async fn search_tracks(state: State<'_, AppState>, query: String) -> Result<Vec<TrackItem>, String> {
    state.innertube.search(&query).await
}

#[tauri::command]
async fn get_up_next(
    state: State<'_, AppState>,
    video_id: String,
    playlist_id: Option<String>,
) -> Result<Vec<TrackItem>, String> {
    state
        .innertube
        .get_up_next(&video_id, playlist_id.as_deref())
        .await
}

#[tauri::command]
async fn get_more_up_next(
    state: State<'_, AppState>,
    video_id: String,
    existing: Vec<TrackItem>,
) -> Result<Vec<TrackItem>, String> {
    state.innertube.get_more_up_next(&video_id, &existing).await
}

#[tauri::command]
async fn resolve_audio(state: State<'_, AppState>, video_id: String) -> Result<String, String> {
    state.audio.resolve_audio_url(&video_id).await
}

#[tauri::command]
async fn get_proxy_base(state: State<'_, AppState>) -> Result<String, String> {
    state.audio.get_proxy_base().await
}

#[tauri::command]
async fn get_lyrics(
    state: State<'_, AppState>,
    title: String,
    artist: String,
    duration_sec: Option<u32>,
) -> Result<LyricsResult, String> {
    Ok(state.lyrics.fetch(&title, &artist, duration_sec).await)
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;
#[cfg(windows)]
const RUN_REG_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(windows)]
const RUN_REG_NAME: &str = "YTMWave";
const AUTOSTART_ARG: &str = "--autostart";

fn is_launched_hidden() -> bool {
    std::env::args().any(|a| {
        let low = a.to_ascii_lowercase();
        low == AUTOSTART_ARG || low == "--minimized" || low == "--hidden"
    })
}

#[cfg(windows)]
fn autostart_command_value() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(format!("\"{}\" {}", exe.to_string_lossy(), AUTOSTART_ARG))
}

#[cfg(windows)]
async fn migrate_autostart_flag() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let mut query = tokio::process::Command::new("reg.exe");
    query.args(["query", RUN_REG_KEY, "/v", RUN_REG_NAME]);
    query.creation_flags(CREATE_NO_WINDOW);
    let Ok(output) = query.output().await else {
        return;
    };
    if !output.status.success() {
        return;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let Some(raw_value) = stdout
        .lines()
        .find_map(|line| line.split_once("REG_SZ").map(|(_, v)| v.trim()))
    else {
        return;
    };
    let raw_lower = raw_value.to_ascii_lowercase();
    if raw_lower.contains(AUTOSTART_ARG) {
        return;
    }
    let exe_lower = exe.to_string_lossy().to_ascii_lowercase();
    if raw_value.trim_matches('"').to_ascii_lowercase() != exe_lower {
        return;
    }
    let Ok(value) = autostart_command_value() else {
        return;
    };
    let mut update = tokio::process::Command::new("reg.exe");
    update.args([
        "add",
        RUN_REG_KEY,
        "/v",
        RUN_REG_NAME,
        "/t",
        "REG_SZ",
        "/d",
        &value,
        "/f",
    ]);
    update.creation_flags(CREATE_NO_WINDOW);
    let _ = update.output().await;
}

#[tauri::command]
async fn get_autostart() -> Result<bool, String> {
    #[cfg(windows)]
    {
        let mut cmd = tokio::process::Command::new("reg.exe");
        cmd.args(["query", RUN_REG_KEY, "/v", RUN_REG_NAME]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        let output = cmd.output().await.map_err(|e| e.to_string())?;
        return Ok(output.status.success());
    }
    #[cfg(not(windows))]
    {
        Ok(false)
    }
}

#[tauri::command]
async fn set_autostart(enabled: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        let mut cmd = tokio::process::Command::new("reg.exe");
        if enabled {
            let value = autostart_command_value()?;
            cmd.args([
                "add",
                RUN_REG_KEY,
                "/v",
                RUN_REG_NAME,
                "/t",
                "REG_SZ",
                "/d",
                &value,
                "/f",
            ]);
        } else {
            cmd.args(["delete", RUN_REG_KEY, "/v", RUN_REG_NAME, "/f"]);
        }
        cmd.creation_flags(CREATE_NO_WINDOW);
        let output = cmd.output().await.map_err(|e| e.to_string())?;
        if enabled && !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(err.trim().to_string());
        }
        return Ok(enabled);
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Ok(false)
    }
}

#[tauri::command]
async fn set_locale(app: AppHandle, state: State<'_, AppState>, locale: String) -> Result<(), String> {
    state.innertube.set_locale(&locale).await;
    let is_es = locale.eq_ignore_ascii_case("es");
    if let Some(tray) = app.tray_by_id("main-tray") {
        if let Ok(menu) = build_tray_menu(&app, is_es) {
            let _ = tray.set_menu(Some(menu));
        }
    }
    Ok(())
}

fn build_tray_menu(app: &AppHandle, is_es: bool) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let show_item = MenuItemBuilder::with_id("show", if is_es { "Abrir YTMWave" } else { "Open YTMWave" }).build(app)?;
    let toggle_item = MenuItemBuilder::with_id("toggle", if is_es { "Reproducir / Pausar" } else { "Play / Pause" }).build(app)?;
    let next_item = MenuItemBuilder::with_id("next", if is_es { "Siguiente" } else { "Next" }).build(app)?;
    let prev_item = MenuItemBuilder::with_id("prev", if is_es { "Anterior" } else { "Previous" }).build(app)?;
    let quit_item = MenuItemBuilder::with_id("quit", if is_es { "Salir" } else { "Quit" }).build(app)?;

    MenuBuilder::new(app)
        .item(&show_item)
        .separator()
        .item(&toggle_item)
        .item(&next_item)
        .item(&prev_item)
        .separator()
        .item(&quit_item)
        .build()
}

#[tauri::command]
async fn add_to_playlist(
    app: AppHandle,
    state: State<'_, AppState>,
    playlist_id: String,
    video_id: String,
) -> Result<(), String> {
    let res = state.innertube.add_to_playlist(&playlist_id, &video_id).await;
    if res.is_err()
        && state.innertube.is_session_expired().await
        && try_refresh_auth_from_webview(&app, true).await
    {
        return state.innertube.add_to_playlist(&playlist_id, &video_id).await;
    }
    res
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("ytmwave"));
            let auth_path = data_dir.join("auth.json");

            let audio = AudioResolver::new();
            let warmup_audio = audio.clone();
            let app_handle_for_audio = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                warmup_audio.set_app_handle(app_handle_for_audio.clone()).await;
                if let Ok(base) = warmup_audio.get_proxy_base().await {
                    if let Ok(url) = format!("{}/player.html", base).parse::<tauri::Url>() {
                        let _ = WebviewWindowBuilder::new(
                            &app_handle_for_audio,
                            "yt-player",
                            WebviewUrl::External(url),
                        )
                        .title("YTMWave Audio")
                        .inner_size(256.0, 144.0)
                        .visible(false)
                        .skip_taskbar(true)
                        .decorations(false)
                        .additional_browser_args(WEBVIEW_ARGS)
                        .build();
                    }
                }
            });

            let voice = VoiceMeterHandle::new();
            voice.start(app.handle().clone());

            #[cfg(windows)]
            start_media_hotkeys(app.handle().clone());

            #[cfg(windows)]
            tauri::async_runtime::spawn(migrate_autostart_flag());

            app.manage(AppState {
                innertube: InnerTubeClient::new(auth_path),
                audio,
                lyrics: LyricsClient::new(),
                voice,
                allow_exit: AtomicBool::new(false),
                auth_refreshing: AtomicBool::new(false),
            });

            start_auth_keepalive(app.handle().clone());

            let launched_hidden = is_launched_hidden();
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                {
                    let _ = window_vibrancy::apply_mica(&window, Some(true))
                        .or_else(|_| window_vibrancy::apply_acrylic(&window, Some((10, 11, 17, 210))));
                }
                if !launched_hidden {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }

            let tray_menu = build_tray_menu(app.handle(), false)?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("YTMWave")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "toggle" => {
                        let _ = app.emit("tray-action", "toggle-play");
                    }
                    "next" => {
                        let _ = app.emit("tray-action", "next");
                    }
                    "prev" => {
                        let _ = app.emit("tray-action", "prev");
                    }
                    "quit" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            state.voice.stop();
                            state.allow_exit.store(true, Ordering::SeqCst);
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let allow = window
                        .app_handle()
                        .try_state::<AppState>()
                        .map(|s| s.allow_exit.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if !allow {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_account,
            refresh_account,
            sign_out,
            open_login_window,
            get_home,
            get_explore,
            get_library_playlists,
            get_playlist,
            search_tracks,
            get_up_next,
            get_more_up_next,
            resolve_audio,
            get_proxy_base,
            get_lyrics,
            add_to_playlist,
            get_autostart,
            set_autostart,
            set_locale,
            yt_play,
            yt_resume,
            yt_pause,
            yt_seek,
            yt_volume,
            yt_meta,
            quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running YTMWave");
}
