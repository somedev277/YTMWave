use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::RwLock;

const ORIGIN: &str = "https://music.youtube.com";
const INNERTUBE_BASE: &str = "https://music.youtube.com/youtubei/v1";
const CLIENT_VERSION: &str = "1.20250210.01.00";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AuthData {
    pub cookie_header: String,
    pub sapisid: String,
    pub account_name: String,
    pub account_handle: String,
    pub account_avatar: String,
    pub logged_in: bool,
    #[serde(default)]
    pub session_expired: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicAccount {
    pub logged_in: bool,
    pub name: String,
    pub handle: String,
    pub avatar: String,
    #[serde(default)]
    pub session_expired: bool,
}

impl From<&AuthData> for PublicAccount {
    fn from(a: &AuthData) -> Self {
        Self {
            logged_in: a.logged_in,
            name: a.account_name.clone(),
            handle: a.account_handle.clone(),
            avatar: a.account_avatar.clone(),
            session_expired: a.session_expired,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackItem {
    pub video_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub thumbnail: String,
    pub duration: String,
    pub duration_sec: u32,
    pub playlist_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCard {
    pub kind: String,
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub thumbnail: String,
    pub video_id: Option<String>,
    pub browse_id: Option<String>,
    pub playlist_id: Option<String>,
    pub wide: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeChip {
    pub text: String,
    pub params: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeShelf {
    pub title: String,
    pub num_per_col: u32,
    pub items: Vec<BrowseCard>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeFeed {
    pub chips: Vec<HomeChip>,
    pub shelves: Vec<HomeShelf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSummary {
    pub browse_id: String,
    pub title: String,
    pub subtitle: String,
    pub thumbnail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistDetail {
    pub browse_id: String,
    pub title: String,
    pub subtitle: String,
    pub description: String,
    pub thumbnail: String,
    pub tracks: Vec<TrackItem>,
}

#[derive(Clone)]
pub struct InnerTubeClient {
    http: reqwest::Client,
    auth: Arc<RwLock<AuthData>>,
    auth_path: PathBuf,
    locale: Arc<RwLock<String>>,
}

impl InnerTubeClient {
    pub fn new(auth_path: PathBuf) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(std::time::Duration::from_secs(18))
            .build()
            .expect("http client");

        let loaded = std::fs::read_to_string(&auth_path)
            .ok()
            .and_then(|s| serde_json::from_str::<AuthData>(&s).ok())
            .unwrap_or_default();

        Self {
            http,
            auth: Arc::new(RwLock::new(loaded)),
            auth_path,
            locale: Arc::new(RwLock::new("en".to_string())),
        }
    }

    pub async fn set_locale(&self, locale: &str) {
        let normalized = if locale.eq_ignore_ascii_case("es") {
            "es"
        } else {
            "en"
        };
        *self.locale.write().await = normalized.to_string();
    }

    pub async fn locale(&self) -> String {
        self.locale.read().await.clone()
    }

    pub async fn public_account(&self) -> PublicAccount {
        let guard = self.auth.read().await;
        PublicAccount::from(&*guard)
    }

    pub async fn set_cookies(&self, cookie_header: String, sapisid: String) -> Result<PublicAccount, String> {
        {
            let mut guard = self.auth.write().await;
            guard.cookie_header = cookie_header;
            guard.sapisid = sapisid;
            guard.logged_in = !guard.sapisid.is_empty();
            guard.session_expired = false;
        }
        let _ = self.refresh_account_profile().await;
        let snapshot = self.auth.read().await.clone();
        self.persist(&snapshot)?;
        Ok(PublicAccount::from(&snapshot))
    }

    pub async fn update_cookies_only(
        &self,
        cookie_header: String,
        sapisid: String,
    ) -> Result<(PublicAccount, bool), String> {
        let mut guard = self.auth.write().await;
        let was_expired = guard.session_expired || !guard.logged_in;
        let changed = guard.cookie_header != cookie_header || guard.sapisid != sapisid;
        guard.cookie_header = cookie_header;
        guard.sapisid = sapisid;
        guard.logged_in = !guard.sapisid.is_empty();
        guard.session_expired = false;
        let snapshot = guard.clone();
        drop(guard);
        if changed || was_expired {
            self.persist(&snapshot)?;
        }
        Ok((PublicAccount::from(&snapshot), was_expired))
    }

    pub async fn auth_snapshot(&self) -> (bool, bool, String, String) {
        let guard = self.auth.read().await;
        (
            guard.logged_in,
            guard.session_expired,
            guard.cookie_header.clone(),
            guard.sapisid.clone(),
        )
    }

    pub async fn is_session_expired(&self) -> bool {
        let guard = self.auth.read().await;
        guard.logged_in && guard.session_expired
    }

    pub async fn verify_current_session(&self) -> bool {
        let (logged_in, _, cookie_header, sapisid) = self.auth_snapshot().await;
        if !logged_in {
            return false;
        }
        self.verify_cookies_live(&cookie_header, &sapisid).await
    }

    pub async fn verify_cookies_live(&self, cookie_header: &str, sapisid: &str) -> bool {
        if cookie_header.is_empty() || sapisid.is_empty() {
            return false;
        }
        let hl = self.locale().await;
        let url = format!("{}/account/account_menu?prettyPrint=false", INNERTUBE_BASE);
        let body = serde_json::json!({
            "context": {
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": CLIENT_VERSION,
                    "hl": hl,
                    "gl": "US",
                    "platform": "DESKTOP"
                }
            }
        });
        let Ok(resp) = self
            .http
            .post(&url)
            .header("Origin", ORIGIN)
            .header("Referer", format!("{}/", ORIGIN))
            .header("X-YouTube-Client-Name", "67")
            .header("X-YouTube-Client-Version", CLIENT_VERSION)
            .header("Cookie", cookie_header)
            .header("Authorization", Self::build_sapisid_hash(sapisid))
            .header("X-Goog-AuthUser", "0")
            .header("X-Origin", ORIGIN)
            .json(&body)
            .send()
            .await
        else {
            return false;
        };
        if !resp.status().is_success() {
            return false;
        }
        let Ok(json) = resp.json::<serde_json::Value>().await else {
            return false;
        };
        if find_first_value(&json, "activeAccountHeaderRenderer").is_some() {
            return true;
        }
        matches!(detect_logged_in_flag(&json), Some(true))
    }

    pub async fn mark_session_expired(&self, expired: bool) {
        let mut guard = self.auth.write().await;
        if guard.logged_in && guard.session_expired != expired {
            guard.session_expired = expired;
        }
    }

    pub async fn sign_out(&self) -> Result<(), String> {
        *self.auth.write().await = AuthData::default();
        if self.auth_path.exists() {
            let _ = std::fs::remove_file(&self.auth_path);
        }
        Ok(())
    }

    fn persist(&self, data: &AuthData) -> Result<(), String> {
        if let Some(parent) = self.auth_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
        std::fs::write(&self.auth_path, json).map_err(|e| e.to_string())
    }

    fn build_sapisid_hash(sapisid: &str) -> String {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let mut hasher = Sha1::new();
        hasher.update(format!("{} {} {}", ts, sapisid, ORIGIN).as_bytes());
        format!("SAPISIDHASH {}_{}", ts, hex::encode(hasher.finalize()))
    }

    async fn post(&self, endpoint: &str, mut body: serde_json::Value) -> Result<serde_json::Value, String> {
        let url = if endpoint.contains('?') {
            format!("{}/{}&prettyPrint=false", INNERTUBE_BASE, endpoint)
        } else {
            format!("{}/{}?prettyPrint=false", INNERTUBE_BASE, endpoint)
        };
        let hl = self.locale().await;
        let accept_lang = if hl == "es" {
            "es,en;q=0.9"
        } else {
            "en-US,en;q=0.9,es;q=0.8"
        };
        if let Some(obj) = body.as_object_mut() {
            obj.insert(
                "context".to_string(),
                serde_json::json!({
                    "client": {
                        "clientName": "WEB_REMIX",
                        "clientVersion": CLIENT_VERSION,
                        "hl": hl,
                        "gl": "US",
                        "platform": "DESKTOP"
                    }
                }),
            );
        }

        let auth = self.auth.read().await.clone();
        let mut req = self
            .http
            .post(&url)
            .header("Origin", ORIGIN)
            .header("Referer", format!("{}/", ORIGIN))
            .header("X-YouTube-Client-Name", "67")
            .header("X-YouTube-Client-Version", CLIENT_VERSION)
            .header("Accept-Language", accept_lang)
            .json(&body);

        if auth.logged_in && !auth.cookie_header.is_empty() && !auth.sapisid.is_empty() {
            req = req
                .header("Cookie", &auth.cookie_header)
                .header("Authorization", Self::build_sapisid_hash(&auth.sapisid))
                .header("X-Goog-AuthUser", "0")
                .header("X-Origin", ORIGIN);
        }

        let resp = req.send().await.map_err(|e| format!("Network error: {}", e))?;
        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            if auth.logged_in {
                self.mark_session_expired(true).await;
            }
            return Err(format!("HTTP {}", resp.status()));
        }
        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status()));
        }

        let set_cookies: Vec<String> = resp
            .headers()
            .get_all(reqwest::header::SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok().map(|s| s.to_string()))
            .collect();

        if auth.logged_in && !set_cookies.is_empty() {
            let merged = merge_set_cookies(&auth.cookie_header, &set_cookies);
            let next_sapisid = extract_sapisid(&merged);
            let sapisid_changed = matches!(&next_sapisid, Some(s) if s != &auth.sapisid);
            if merged != auth.cookie_header || sapisid_changed {
                let mut guard = self.auth.write().await;
                guard.cookie_header = merged;
                if let Some(s) = next_sapisid {
                    guard.sapisid = s;
                }
                let snapshot = guard.clone();
                drop(guard);
                let _ = self.persist(&snapshot);
            }
        }

        let json = resp
            .json::<serde_json::Value>()
            .await
            .map_err(|e| format!("JSON parse error: {}", e))?;

        if auth.logged_in {
            if let Some(is_logged_in) = detect_logged_in_flag(&json) {
                self.mark_session_expired(!is_logged_in).await;
            }
        }

        Ok(json)
    }

    pub async fn refresh_account_profile(&self) -> Result<PublicAccount, String> {
        let data = self.post("account/account_menu", serde_json::json!({})).await?;
        let mut name = String::new();
        let mut handle = String::new();
        let mut avatar = String::new();

        if let Some(header) = find_first_value(&data, "activeAccountHeaderRenderer") {
            name = runs_text(header.get("accountName"));
            handle = runs_text(header.get("channelHandle"));
            if handle.is_empty() {
                handle = runs_text(header.get("email"));
            }
            avatar = best_thumb(header.get("accountPhoto"));
        }

        let is_es = self.locale().await == "es";
        let mut guard = self.auth.write().await;
        if !name.is_empty() {
            guard.account_name = name;
        } else if guard.account_name.is_empty() {
            guard.account_name = if is_es { "Mi cuenta" } else { "My Account" }.to_string();
        }
        if !handle.is_empty() {
            guard.account_handle = handle;
        }
        if !avatar.is_empty() {
            guard.account_avatar = avatar;
        }
        let snapshot = guard.clone();
        drop(guard);
        let _ = self.persist(&snapshot);
        Ok(PublicAccount::from(&snapshot))
    }

    pub async fn get_home_feed(&self, browse_id: &str, params: Option<&str>, max_pages: usize) -> Result<HomeFeed, String> {
        let mut payload = serde_json::json!({ "browseId": browse_id });
        if let Some(p) = params {
            if !p.trim().is_empty() {
                if let Some(obj) = payload.as_object_mut() {
                    obj.insert("params".to_string(), serde_json::json!(p));
                }
            }
        }

        let mut data = self.post("browse", payload).await?;
        let mut chips = Vec::new();
        let mut raw_chips = Vec::new();
        collect_by_key(&data, "chipCloudChipRenderer", &mut raw_chips);
        for c in raw_chips {
            let text = runs_text(c.get("text"));
            let c_params = c
                .pointer("/navigationEndpoint/browseEndpoint/params")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            if !text.is_empty() && !c_params.is_empty() {
                chips.push(HomeChip { text, params: c_params });
            }
        }

        let mut shelves = Vec::new();
        let mut seen_titles = HashSet::new();
        let default_shelf_title = if self.locale().await == "es" {
            "Para ti"
        } else {
            "For you"
        };
        append_shelves_from_response(&data, &mut shelves, &mut seen_titles, default_shelf_title);

        for _ in 0..max_pages {
            let Some(next_token) = find_first_value(&data, "nextContinuationData")
                .and_then(|c| c.get("continuation"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
            else {
                break;
            };
            let ep = format!(
                "browse?ctoken={}&continuation={}&type=next",
                urlencoding::encode(&next_token),
                urlencoding::encode(&next_token)
            );
            match self.post(&ep, serde_json::json!({})).await {
                Ok(next_data) => {
                    append_shelves_from_response(&next_data, &mut shelves, &mut seen_titles, default_shelf_title);
                    data = next_data;
                }
                Err(_) => break,
            }
        }

        // Remove seasonal/holiday shelves and move "Favoritos olvidados" lower below discovery shelves
        shelves.retain(|s| !is_seasonal_shelf(&s.title));
        let mut forgotten = Vec::new();
        let mut main_shelves = Vec::new();
        for s in shelves {
            let low = s.title.to_lowercase();
            if low.contains("favoritos olvidados") || low.contains("forgotten favorites") {
                forgotten.push(s);
            } else {
                main_shelves.push(s);
            }
        }
        if !forgotten.is_empty() {
            let insert_at = main_shelves
                .iter()
                .position(|s| {
                    let l = s.title.to_lowercase();
                    l.contains("descubrimiento") || l.contains("discovery") || l.contains("volver a escuchar")
                })
                .map(|i| (i + 1).min(main_shelves.len()))
                .unwrap_or_else(|| main_shelves.len().min(3));
            for (offset, item) in forgotten.into_iter().enumerate() {
                main_shelves.insert(insert_at + offset, item);
            }
        }

        Ok(HomeFeed {
            chips,
            shelves: main_shelves,
        })
    }

    pub async fn get_library_playlists(&self) -> Result<Vec<PlaylistSummary>, String> {
        let data = self
            .post("browse", serde_json::json!({ "browseId": "FEmusic_liked_playlists" }))
            .await?;
        let mut out = Vec::new();
        let mut seen = HashSet::new();

        let mut two_rows = Vec::new();
        collect_by_key(&data, "musicTwoRowItemRenderer", &mut two_rows);
        for item in two_rows {
            let browse_id = item
                .pointer("/navigationEndpoint/browseEndpoint/browseId")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let title = runs_text(item.get("title"));
            if browse_id.is_empty() || title.is_empty() || !seen.insert(browse_id.clone()) {
                continue;
            }
            if browse_id == "FEmusic_history" || browse_id == "FEmusic_library_landing" {
                continue;
            }
            out.push(PlaylistSummary {
                browse_id,
                title,
                subtitle: runs_text(item.get("subtitle")),
                thumbnail: best_thumb(item.get("thumbnailRenderer")),
            });
        }

        if !out.iter().any(|p| p.browse_id == "VLLM") {
            let is_es = self.locale().await == "es";
            out.insert(
                0,
                PlaylistSummary {
                    browse_id: "VLLM".to_string(),
                    title: if is_es { "Música que te gustó" } else { "Liked Music" }.to_string(),
                    subtitle: if is_es { "Playlist autogenerada" } else { "Auto-generated playlist" }.to_string(),
                    thumbnail: String::new(),
                },
            );
        }
        Ok(out)
    }

    pub async fn get_playlist(&self, browse_id: &str) -> Result<PlaylistDetail, String> {
        let normalized = if browse_id == "LM" {
            "VLLM".to_string()
        } else if browse_id.starts_with("PL") || browse_id.starts_with("RD") || browse_id.starts_with("OLAK") {
            format!("VL{}", browse_id)
        } else {
            browse_id.to_string()
        };

        let data = self
            .post("browse", serde_json::json!({ "browseId": normalized }))
            .await?;

        let mut title = String::new();
        let mut subtitle = String::new();
        let mut description = String::new();
        let mut thumbnail = String::new();

        if let Some(h) = find_first_value(&data, "musicResponsiveHeaderRenderer")
            .or_else(|| find_first_value(&data, "musicDetailHeaderRenderer"))
            .or_else(|| {
                find_first_value(&data, "musicEditablePlaylistDetailHeaderRenderer")
                    .and_then(|e| e.pointer("/header/musicDetailHeaderRenderer"))
            })
        {
            title = runs_text(h.get("title"));
            subtitle = runs_text(h.get("subtitle"));
            description = runs_text(h.get("description"));
            thumbnail = best_thumb(h.get("thumbnail"));
        }

        let mut rows = Vec::new();
        collect_by_key(&data, "musicResponsiveListItemRenderer", &mut rows);
        let mut tracks = Vec::new();
        for row in rows {
            if let Some(t) = parse_track_from_row(row, Some(&normalized)) {
                tracks.push(t);
            }
        }

        if title.is_empty() && normalized == "VLLM" {
            let is_es = self.locale().await == "es";
            title = if is_es { "Música que te gustó" } else { "Liked Music" }.to_string();
        }
        if thumbnail.is_empty() {
            if let Some(first) = tracks.first() {
                thumbnail = first.thumbnail.clone();
            }
        }

        Ok(PlaylistDetail {
            browse_id: normalized,
            title,
            subtitle,
            description,
            thumbnail,
            tracks,
        })
    }

    pub async fn search(&self, query: &str) -> Result<Vec<TrackItem>, String> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let data = self
            .post(
                "search",
                serde_json::json!({
                    "query": trimmed,
                    "params": "EgWKAQIIAWoMEAMQBBAJEAoQBRAV"
                }),
            )
            .await?;

        let mut rows = Vec::new();
        collect_by_key(&data, "musicResponsiveListItemRenderer", &mut rows);
        let mut candidates = Vec::new();
        for row in rows {
            if let Some(t) = parse_track_from_row(row, None) {
                let preferred = is_preferred_audio_track(row);
                candidates.push((t, preferred));
            }
        }

        if candidates.is_empty() {
            let fallback = self
                .post("search", serde_json::json!({ "query": trimmed }))
                .await?;
            let mut rows2 = Vec::new();
            collect_by_key(&fallback, "musicResponsiveListItemRenderer", &mut rows2);
            for row in rows2 {
                if let Some(t) = parse_track_from_row(row, None) {
                    let preferred = is_preferred_audio_track(row);
                    candidates.push((t, preferred));
                }
            }
        }
        Ok(dedup_tracks(candidates, None))
    }

    pub async fn get_up_next(&self, video_id: &str, playlist_id: Option<&str>) -> Result<Vec<TrackItem>, String> {
        let mut payload = serde_json::json!({
            "videoId": video_id,
            "isAudioOnly": true,
            "enablePersistentPlaylistPanel": true
        });
        if let Some(pid) = playlist_id {
            if let Some(obj) = payload.as_object_mut() {
                let clean = pid.strip_prefix("VL").unwrap_or(pid);
                obj.insert("playlistId".to_string(), serde_json::json!(clean));
            }
        } else if let Some(obj) = payload.as_object_mut() {
            obj.insert("playlistId".to_string(), serde_json::json!(format!("RDAMVM{}", video_id)));
        }

        let data = self.post("next", payload).await?;
        let mut candidates = parse_up_next_panels(&data, playlist_id);

        let mut next_data = data;
        for _ in 0..1 {
            let unique_so_far = dedup_tracks(candidates.clone(), Some(video_id)).len();
            if unique_so_far >= 22 {
                break;
            }
            let Some(next_token) = find_first_value(&next_data, "nextContinuationData")
                .and_then(|c| c.get("continuation"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
            else {
                break;
            };
            let ep = format!(
                "next?ctoken={}&continuation={}&type=next",
                urlencoding::encode(&next_token),
                urlencoding::encode(&next_token)
            );
            match self.post(&ep, serde_json::json!({})).await {
                Ok(page) => {
                    let more = parse_up_next_panels(&page, playlist_id);
                    if more.is_empty() {
                        break;
                    }
                    candidates.extend(more);
                    next_data = page;
                }
                Err(_) => break,
            }
        }
        Ok(dedup_tracks(candidates, Some(video_id)))
    }

    pub async fn get_more_up_next(
        &self,
        video_id: &str,
        existing: &[TrackItem],
    ) -> Result<Vec<TrackItem>, String> {
        let payload = serde_json::json!({
            "videoId": video_id,
            "playlistId": format!("RDAMVM{}", video_id),
            "isAudioOnly": true,
            "enablePersistentPlaylistPanel": true
        });
        let data = self.post("next", payload).await?;
        let mut candidates = parse_up_next_panels(&data, None);

        if let Some(next_token) = find_first_value(&data, "nextContinuationData")
            .and_then(|c| c.get("continuation"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
        {
            let fresh = dedup_against_existing(existing, candidates.clone());
            if fresh.len() < 12 {
                let ep = format!(
                    "next?ctoken={}&continuation={}&type=next",
                    urlencoding::encode(&next_token),
                    urlencoding::encode(&next_token)
                );
                if let Ok(page) = self.post(&ep, serde_json::json!({})).await {
                    candidates.extend(parse_up_next_panels(&page, None));
                }
            }
        }

        Ok(dedup_against_existing(existing, candidates))
    }

    pub async fn add_to_playlist(&self, playlist_id: &str, video_id: &str) -> Result<(), String> {
        let is_es = self.locale().await == "es";
        let auth = self.auth.read().await;
        if !auth.logged_in {
            return Err(if is_es {
                "Inicia sesión para guardar en playlists de tu cuenta"
            } else {
                "Sign in to save tracks to your account playlists"
            }
            .to_string());
        }
        drop(auth);

        let clean_pl = playlist_id.trim();
        let clean_pl = clean_pl.strip_prefix("VL").unwrap_or(clean_pl);
        let clean_vid = video_id.trim();
        if clean_pl.is_empty() || clean_vid.is_empty() {
            return Err(if is_es {
                "Datos de playlist o canción inválidos"
            } else {
                "Invalid playlist or track data"
            }
            .to_string());
        }

        let resp = self
            .post(
                "browse/edit_playlist",
                serde_json::json!({
                    "playlistId": clean_pl,
                    "actions": [
                        {
                            "addedVideoId": clean_vid,
                            "action": "ACTION_ADD_VIDEO"
                        }
                    ]
                }),
            )
            .await?;

        let status = resp
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or_default();
        if status == "STATUS_SUCCEEDED" {
            return Ok(());
        }
        let err_msg = resp
            .pointer("/actions/0/status")
            .and_then(|v| v.as_str())
            .or_else(|| resp.pointer("/error/message").and_then(|v| v.as_str()))
            .unwrap_or(if is_es {
                "No se pudo agregar a esta playlist"
            } else {
                "Could not add to this playlist"
            });
        Err(err_msg.to_string())
    }
}

fn extract_sapisid(cookie_header: &str) -> Option<String> {
    let mut fallback = None;
    for part in cookie_header.split(';') {
        if let Some((k, v)) = part.trim().split_once('=') {
            let key = k.trim();
            let val = v.trim();
            if val.is_empty() {
                continue;
            }
            if key == "SAPISID" {
                return Some(val.to_string());
            }
            if key == "__Secure-3PAPISID" && fallback.is_none() {
                fallback = Some(val.to_string());
            }
        }
    }
    fallback
}

fn merge_set_cookies(existing: &str, set_cookies: &[String]) -> String {
    let mut order: Vec<String> = Vec::new();
    let mut map: std::collections::HashMap<String, String> = std::collections::HashMap::new();

    for part in existing.split(';') {
        let trimmed = part.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            let key = k.trim().to_string();
            if !map.contains_key(&key) {
                order.push(key.clone());
            }
            map.insert(key, v.trim().to_string());
        }
    }

    for raw in set_cookies {
        let mut segments = raw.split(';');
        let Some(first) = segments.next() else {
            continue;
        };
        let Some((k, v)) = first.trim().split_once('=') else {
            continue;
        };
        let key = k.trim().to_string();
        let val = v.trim().to_string();
        if key.is_empty() {
            continue;
        }
        let max_age_zero = segments.any(|attr| {
            let low = attr.trim().to_ascii_lowercase();
            low == "max-age=0" || low.starts_with("max-age=-")
        });
        if max_age_zero
            || val.is_empty()
            || val.eq_ignore_ascii_case("EXPIRED")
            || val.eq_ignore_ascii_case("deleted")
        {
            map.remove(&key);
            continue;
        }
        if !map.contains_key(&key) {
            order.push(key.clone());
        }
        map.insert(key, val);
    }

    order
        .into_iter()
        .filter_map(|k| map.get(&k).map(|v| format!("{}={}", k, v)))
        .collect::<Vec<_>>()
        .join("; ")
}

fn detect_logged_in_flag(val: &serde_json::Value) -> Option<bool> {
    let arr = val.pointer("/responseContext/serviceTrackingParams")?.as_array()?;
    for svc in arr {
        if let Some(params) = svc.get("params").and_then(|p| p.as_array()) {
            for p in params {
                let key = p.get("key").and_then(|v| v.as_str()).unwrap_or_default();
                if key == "logged_in" || key == "yt_li" {
                    let v = p.get("value").and_then(|v| v.as_str()).unwrap_or_default();
                    if v == "1" {
                        return Some(true);
                    }
                    if v == "0" {
                        return Some(false);
                    }
                }
            }
        }
    }
    None
}

fn is_seasonal_shelf(title: &str) -> bool {
    let low = title.to_lowercase();
    const KEYWORDS: &[&str] = &[
        "felices fiestas",
        "navidad",
        "navideñ",
        "holiday",
        "christmas",
        "posadas",
        "año nuevo",
        "new year",
        "halloween",
        "san valentín",
        "valentine",
        "día de muertos",
        "noche de paz",
        "villancico",
        "temporada",
        "season's",
    ];
    KEYWORDS.iter().any(|k| low.contains(k))
}

fn append_shelves_from_response(
    data: &serde_json::Value,
    out: &mut Vec<HomeShelf>,
    seen_titles: &mut HashSet<String>,
    default_title: &str,
) {
    let mut raw_shelves = Vec::new();
    collect_by_key(data, "musicCarouselShelfRenderer", &mut raw_shelves);
    collect_by_key(data, "musicImmersiveCarouselShelfRenderer", &mut raw_shelves);
    collect_by_key(data, "musicShelfRenderer", &mut raw_shelves);

    for shelf in raw_shelves {
        let title = shelf
            .get("header")
            .and_then(|h| {
                h.get("musicCarouselShelfBasicHeaderRenderer")
                    .or_else(|| h.get("musicImmersiveCarouselShelfRenderer"))
            })
            .map(|hr| runs_text(hr.get("title")))
            .or_else(|| Some(runs_text(shelf.get("title"))))
            .unwrap_or_default();

        let num_per_col = shelf
            .get("numItemsPerColumn")
            .and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
            })
            .unwrap_or(1) as u32;

        let mut items = Vec::new();
        if let Some(contents) = shelf.get("contents").and_then(|c| c.as_array()) {
            for entry in contents {
                if let Some(two) = entry.get("musicTwoRowItemRenderer") {
                    if let Some(card) = parse_two_row_card(two) {
                        items.push(card);
                    }
                } else if let Some(row) = entry.get("musicResponsiveListItemRenderer") {
                    if let Some(card) = parse_responsive_card(row) {
                        items.push(card);
                    }
                }
            }
        }

        if items.is_empty() {
            continue;
        }
        let clean_title = if title.is_empty() {
            default_title.to_string()
        } else {
            title
        };
        if !seen_titles.insert(clean_title.clone()) {
            continue;
        }
        out.push(HomeShelf {
            title: clean_title,
            num_per_col: if num_per_col > 1 { num_per_col } else if items.iter().all(|i| i.kind == "song") && items.len() >= 8 { 4 } else { 1 },
            items,
        });
    }
}

fn parse_two_row_card(item: &serde_json::Value) -> Option<BrowseCard> {
    let title = runs_text(item.get("title"));
    if title.is_empty() {
        return None;
    }
    let subtitle = runs_text(item.get("subtitle"));
    let thumbnail = best_thumb(item.get("thumbnailRenderer"));
    let aspect = item
        .get("aspectRatio")
        .and_then(|v| v.as_str())
        .unwrap_or_default();
    let wide = aspect.contains("RECTANGLE");
    let video_id = item
        .pointer("/navigationEndpoint/watchEndpoint/videoId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let playlist_id = item
        .pointer("/navigationEndpoint/watchEndpoint/playlistId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let browse_id = item
        .pointer("/navigationEndpoint/browseEndpoint/browseId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let (kind, id) = if let Some(ref vid) = video_id {
        ("song".to_string(), vid.clone())
    } else if let Some(ref bid) = browse_id {
        ("playlist".to_string(), bid.clone())
    } else {
        return None;
    };

    Some(BrowseCard {
        kind,
        id,
        title,
        subtitle,
        thumbnail,
        video_id,
        browse_id,
        playlist_id,
        wide,
    })
}

fn parse_responsive_card(row: &serde_json::Value) -> Option<BrowseCard> {
    let track = parse_track_from_row(row, None)?;
    Some(BrowseCard {
        kind: "song".to_string(),
        id: track.video_id.clone(),
        title: track.title,
        subtitle: if track.album.is_empty() {
            track.artist
        } else {
            format!("{} • {}", track.artist, track.album)
        },
        thumbnail: track.thumbnail,
        video_id: Some(track.video_id),
        browse_id: None,
        playlist_id: track.playlist_id,
        wide: false,
    })
}

fn parse_track_from_row(row: &serde_json::Value, default_playlist: Option<&str>) -> Option<TrackItem> {
    let video_id = row
        .pointer("/playlistItemData/videoId")
        .and_then(|v| v.as_str())
        .or_else(|| {
            row.pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId")
                .and_then(|v| v.as_str())
        })
        .or_else(|| row.pointer("/navigationEndpoint/watchEndpoint/videoId").and_then(|v| v.as_str()))
        .map(|s| s.to_string())?;

    let mut title = String::new();
    let mut artist = String::new();
    let mut album = String::new();
    let mut duration = String::new();

    if let Some(cols) = row.get("flexColumns").and_then(|v| v.as_array()) {
        if let Some(c0) = cols.first() {
            title = runs_text(c0.pointer("/musicResponsiveListItemFlexColumnRenderer/text"));
        }
        if let Some(c1) = cols.get(1) {
            let line = runs_text(c1.pointer("/musicResponsiveListItemFlexColumnRenderer/text"));
            let parts: Vec<&str> = line.split('•').map(|p| p.trim()).filter(|p| !p.is_empty()).collect();
            if !parts.is_empty() {
                let first = parts[0];
                if (first.eq_ignore_ascii_case("canción")
                    || first.eq_ignore_ascii_case("song")
                    || first.eq_ignore_ascii_case("video"))
                    && parts.len() > 1
                {
                    artist = parts[1].to_string();
                    if parts.len() > 2 && !looks_like_duration(parts[2]) {
                        album = parts[2].to_string();
                    }
                } else {
                    artist = first.to_string();
                    if parts.len() > 1
                        && !looks_like_duration(parts[1])
                        && !parts[1].contains("reproducc")
                        && !parts[1].contains("vistas")
                    {
                        album = parts[1].to_string();
                    }
                }
            }
            for p in &parts {
                if looks_like_duration(p) {
                    duration = (*p).to_string();
                }
            }
        }
        if let Some(c2) = cols.get(2) {
            let maybe = runs_text(c2.pointer("/musicResponsiveListItemFlexColumnRenderer/text"));
            if album.is_empty() && !looks_like_duration(&maybe) && !maybe.contains("reproducc") {
                album = maybe;
            }
        }
    }

    if let Some(fixed) = row.get("fixedColumns").and_then(|v| v.as_array()) {
        for f in fixed {
            let t = runs_text(f.pointer("/musicResponsiveListItemFixedColumnRenderer/text"));
            if looks_like_duration(&t) {
                duration = t;
            }
        }
    }

    if title.is_empty() {
        return None;
    }

    let playlist_id = row
        .pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/playlistId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or_else(|| default_playlist.map(|s| s.to_string()));

    Some(TrackItem {
        video_id,
        title,
        artist,
        album,
        thumbnail: best_thumb(row.get("thumbnail")),
        duration_sec: parse_duration_sec(&duration),
        duration,
        playlist_id,
    })
}

fn looks_like_duration(s: &str) -> bool {
    let t = s.trim();
    if t.is_empty() || t.len() > 8 {
        return false;
    }
    t.contains(':') && t.chars().all(|c| c.is_ascii_digit() || c == ':')
}

fn parse_duration_sec(s: &str) -> u32 {
    let parts: Vec<u32> = s
        .trim()
        .split(':')
        .filter_map(|p| p.parse::<u32>().ok())
        .collect();
    match parts.as_slice() {
        [m, sec] => m * 60 + sec,
        [h, m, sec] => h * 3600 + m * 60 + sec,
        _ => 0,
    }
}

fn runs_text(val: Option<&serde_json::Value>) -> String {
    let Some(v) = val else {
        return String::new();
    };
    if let Some(s) = v.get("simpleText").and_then(|x| x.as_str()) {
        return s.to_string();
    }
    if let Some(runs) = v.get("runs").and_then(|x| x.as_array()) {
        return runs
            .iter()
            .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
            .collect::<String>();
    }
    String::new()
}

fn best_thumb(val: Option<&serde_json::Value>) -> String {
    let Some(v) = val else {
        return String::new();
    };
    let mut lists = Vec::new();
    collect_by_key(v, "thumbnails", &mut lists);
    let mut best_url = String::new();
    let mut best_w: u64 = 0;
    for list in lists {
        if let Some(arr) = list.as_array() {
            for item in arr {
                let w = item.get("width").and_then(|x| x.as_u64()).unwrap_or(0);
                if let Some(u) = item.get("url").and_then(|x| x.as_str()) {
                    let clean = if u.starts_with("//") {
                        format!("https:{}", u)
                    } else {
                        u.to_string()
                    };
                    if w >= best_w {
                        best_w = w;
                        best_url = clean;
                    }
                }
            }
        }
    }
    if best_url.contains("googleusercontent.com") && best_w < 544 {
        if let Some(eq_idx) = best_url.rfind('=') {
            return format!("{}=w544-h544-l90-rj", &best_url[..eq_idx]);
        }
    }
    best_url
}

fn collect_by_key<'a>(val: &'a serde_json::Value, key: &str, out: &mut Vec<&'a serde_json::Value>) {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(hit) = map.get(key) {
                out.push(hit);
            }
            for v in map.values() {
                collect_by_key(v, key, out);
            }
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                collect_by_key(v, key, out);
            }
        }
        _ => {}
    }
}

fn find_first_value<'a>(val: &'a serde_json::Value, key: &str) -> Option<&'a serde_json::Value> {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(hit) = map.get(key) {
                return Some(hit);
            }
            for v in map.values() {
                if let Some(found) = find_first_value(v, key) {
                    return Some(found);
                }
            }
            None
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                if let Some(found) = find_first_value(v, key) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

fn is_preferred_audio_track(node: &serde_json::Value) -> bool {
    if let Some(mvt) = find_first_value(node, "musicVideoType").and_then(|v| v.as_str()) {
        return mvt == "MUSIC_VIDEO_TYPE_ATV";
    }
    if let Some(thumb) = node.get("thumbnail") {
        let mut lists = Vec::new();
        collect_by_key(thumb, "thumbnails", &mut lists);
        for list in lists {
            if let Some(arr) = list.as_array() {
                if let Some(last) = arr.last() {
                    let w = last.get("width").and_then(|x| x.as_u64()).unwrap_or(0);
                    let h = last.get("height").and_then(|x| x.as_u64()).unwrap_or(0);
                    if w > 0 && h > 0 {
                        return w == h;
                    }
                }
            }
        }
    }
    false
}

fn fold_accents(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars().flat_map(|c| c.to_lowercase()) {
        let mapped = match ch {
            'á' | 'à' | 'ä' | 'â' | 'ã' | 'å' | 'ā' => 'a',
            'é' | 'è' | 'ë' | 'ê' | 'ē' => 'e',
            'í' | 'ì' | 'ï' | 'î' | 'ī' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' | 'ø' | 'ō' => 'o',
            'ú' | 'ù' | 'ü' | 'û' | 'ū' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            'ý' | 'ÿ' => 'y',
            other => other,
        };
        out.push(mapped);
    }
    out
}

fn normalize_plain(input: &str) -> String {
    let folded = fold_accents(input);
    let mut out = String::with_capacity(folded.len());
    let mut prev_space = true;
    for ch in folded.chars() {
        if ch.is_alphanumeric() {
            out.push(ch);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn is_alternate_recording_tag(tag_folded: &str) -> Option<&'static str> {
    const KEEP_MARKERS: &[(&str, &str)] = &[
        ("remix", "remix"),
        ("en vivo", "live"),
        ("live", "live"),
        ("vivo", "live"),
        ("acustico", "acoustic"),
        ("acustica", "acoustic"),
        ("acoustic", "acoustic"),
        ("instrumental", "instrumental"),
        ("slowed", "slowed"),
        ("sped up", "spedup"),
        ("speed up", "spedup"),
        ("nightcore", "nightcore"),
        ("reverb", "reverb"),
        ("demo", "demo"),
        ("unplugged", "unplugged"),
        ("sesion", "session"),
        ("session", "session"),
        ("bzrp", "bzrp"),
        ("tiny desk", "tinydesk"),
        ("cover", "cover"),
        ("karaoke", "karaoke"),
        ("mashup", "mashup"),
        ("vip", "vip"),
        ("extended", "extended"),
        ("orchestral", "orchestral"),
        ("piano", "piano"),
        ("stripped", "stripped"),
    ];
    for &(needle, canonical) in KEEP_MARKERS {
        if tag_folded.contains(needle) {
            return Some(canonical);
        }
    }
    None
}

fn is_featured_tag(tag_folded: &str) -> Option<&str> {
    let t = tag_folded.trim();
    for prefix in ["feat.", "feat ", "ft.", "ft ", "with ", "con "] {
        if let Some(rest) = t.strip_prefix(prefix) {
            let clean = rest.trim();
            if !clean.is_empty() {
                return Some(clean);
            }
        }
    }
    None
}

fn is_noise_tag(tag_folded: &str) -> bool {
    const NOISE_MARKERS: &[&str] = &[
        "official",
        "oficial",
        "video",
        "audio",
        "lyric",
        "lyrics",
        "letra",
        "visualizer",
        "visualiser",
        "remaster",
        "explicit",
        "clean",
        "full version",
        "album version",
        "single version",
        "interlude",
        "interludio",
        "bonus",
        "prod.",
        "produced by",
        "soundtrack",
        "banda sonora",
        "color coded",
        "sub esp",
        "subtitulad",
        "traducid",
        "hq",
        "hd",
        "4k",
        "8d",
        "mv",
        "m v",
        "clip",
    ];
    NOISE_MARKERS.iter().any(|m| tag_folded.contains(m))
}

fn has_leading_track_number(raw: &str) -> bool {
    let s = raw.trim_start();
    let digit_len = s.chars().take_while(|c| c.is_ascii_digit()).count();
    if digit_len == 0 || digit_len > 3 || digit_len == s.len() {
        return false;
    }
    let rest = &s[digit_len..];
    rest.starts_with('.')
        || rest.starts_with(')')
        || rest.starts_with(" - ")
        || rest.starts_with(" – ")
        || rest.starts_with(" — ")
}

fn strip_leading_track_number(raw: &str) -> &str {
    let s = raw.trim_start();
    if !has_leading_track_number(s) {
        return s;
    }
    let digit_len = s.chars().take_while(|c| c.is_ascii_digit()).count();
    let rest = &s[digit_len..];
    rest.trim_start_matches(['.', ')', '-', '–', '—', ' ', '\t'])
}

struct ParsedTitle {
    core: String,
    full: String,
    variants: Vec<&'static str>,
    extra_artists: Vec<String>,
    is_noisy: bool,
}

fn strip_artist_prefix_from_title(title: &str, artist_tokens: &[String]) -> (String, bool) {
    if artist_tokens.is_empty() {
        return (title.to_string(), false);
    }
    for sep in [" - ", " – ", " — "] {
        if let Some((left, right)) = title.split_once(sep) {
            let right_trim = right.trim();
            if right_trim.len() < 2 {
                continue;
            }
            let left_tokens = normalize_artist_tokens(left);
            let matches_artist = !left_tokens.is_empty()
                && left_tokens
                    .iter()
                    .any(|lt| artist_tokens.iter().any(|at| artist_token_close(lt, at)));
            if matches_artist {
                return (right_trim.to_string(), true);
            }
        }
    }
    (title.to_string(), false)
}

fn parse_canonical_title(title: &str, artist_tokens: &[String]) -> ParsedTitle {
    let trimmed = title.trim();
    let had_track_num = has_leading_track_number(trimmed);
    let without_num = strip_leading_track_number(trimmed);
    let (without_artist_prefix, had_artist_prefix) =
        strip_artist_prefix_from_title(without_num, artist_tokens);
    let folded = fold_accents(&without_artist_prefix);

    let mut core_buf = String::with_capacity(folded.len());
    let mut full_buf = String::with_capacity(folded.len());
    let mut variants: Vec<&'static str> = Vec::new();
    let mut extra_artists: Vec<String> = Vec::new();
    let mut is_noisy = had_track_num || had_artist_prefix;

    let chars: Vec<char> = folded.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        let open = chars[i];
        if open == '(' || open == '[' {
            let close = if open == '(' { ')' } else { ']' };
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == close) {
                let tag: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                let tag_trim = tag.trim();
                if let Some(feat) = is_featured_tag(tag_trim) {
                    extra_artists.extend(normalize_artist_tokens(feat));
                } else if let Some(var) = is_alternate_recording_tag(tag_trim) {
                    variants.push(var);
                    full_buf.push(' ');
                    full_buf.push_str(tag_trim);
                    full_buf.push(' ');
                } else if is_noise_tag(tag_trim) {
                    is_noisy = true;
                } else if !tag_trim.is_empty() {
                    full_buf.push(' ');
                    full_buf.push_str(tag_trim);
                    full_buf.push(' ');
                }
                i += rel_end + 2;
                continue;
            }
        }
        core_buf.push(chars[i]);
        full_buf.push(chars[i]);
        i += 1;
    }

    let strip_inline_feat = |s: &str, out_artists: &mut Vec<String>| -> String {
        for sep in [" feat. ", " feat ", " ft. ", " ft "] {
            if let Some(pos) = s.find(sep) {
                out_artists.extend(normalize_artist_tokens(&s[pos + sep.len()..]));
                return s[..pos].to_string();
            }
        }
        s.to_string()
    };

    let core_clean = normalize_plain(&strip_inline_feat(&core_buf, &mut extra_artists));
    let full_clean = normalize_plain(&strip_inline_feat(&full_buf, &mut Vec::new()));

    let core_words: Vec<&str> = core_clean.split_whitespace().collect();
    if let Some(last) = core_words.last() {
        if let Some(var) = is_alternate_recording_tag(last) {
            if !variants.contains(&var) {
                variants.push(var);
            }
        }
    }
    variants.sort();
    variants.dedup();

    ParsedTitle {
        core: core_clean,
        full: if full_clean.is_empty() {
            String::new()
        } else {
            full_clean
        },
        variants,
        extra_artists,
        is_noisy,
    }
}

fn normalize_artist_tokens(artist: &str) -> Vec<String> {
    let mut cleaned = fold_accents(artist);
    for suffix in [" - topic", " - tema"] {
        if let Some(stripped) = cleaned.strip_suffix(suffix) {
            cleaned = stripped.to_string();
            break;
        }
    }

    let mut padded = format!(" {} ", cleaned);
    for sep in [
        " feat. ", " feat ", " ft. ", " ft ", " with ", " con ", " and ", " vs. ", " vs ",
        " a.k.a. ", " a.k.a ", " aka ", " y ", " e ", " x ", " & ", " / ", " ; ", " + ",
        ",", ";", "&", "/", "+", "\"", "“", "”",
    ] {
        padded = padded.replace(sep, "|");
    }

    let mut tokens: Vec<String> = padded
        .split('|')
        .map(normalize_plain)
        .filter(|t| !t.is_empty())
        .collect();
    tokens.sort();
    tokens.dedup();
    tokens
}

fn levenshtein_bounded(a: &str, b: &str, max_dist: usize) -> bool {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    if ac.len().abs_diff(bc.len()) > max_dist {
        return false;
    }
    let mut prev: Vec<usize> = (0..=bc.len()).collect();
    let mut curr = vec![0usize; bc.len() + 1];
    for (i, &ca) in ac.iter().enumerate() {
        curr[0] = i + 1;
        let mut row_min = curr[0];
        for (j, &cb) in bc.iter().enumerate() {
            let cost = usize::from(ca != cb);
            let del = prev[j + 1] + 1;
            let ins = curr[j] + 1;
            let sub = prev[j] + cost;
            let v = del.min(ins).min(sub);
            curr[j + 1] = v;
            row_min = row_min.min(v);
        }
        if row_min > max_dist {
            return false;
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[bc.len()] <= max_dist
}

fn artist_token_close(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    let min_len = a.chars().count().min(b.chars().count());
    if min_len >= 5 {
        let (shorter, longer) = if a.len() <= b.len() { (a, b) } else { (b, a) };
        if is_whole_word_prefix(shorter, longer) || longer.ends_with(&format!(" {}", shorter)) {
            return true;
        }
    }
    let max_dist = if min_len >= 8 {
        2
    } else if min_len >= 4 {
        1
    } else {
        0
    };
    max_dist > 0 && levenshtein_bounded(a, b, max_dist)
}

fn artists_match_any(a: &[String], b: &[String]) -> bool {
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    a.iter()
        .any(|ta| b.iter().any(|tb| artist_token_close(ta, tb)))
}

fn has_short_skit_tag(title_raw: &str) -> bool {
    let low = fold_accents(title_raw);
    low.contains("(intro)") || low.contains("[intro]")
        || low.contains("(outro)") || low.contains("[outro]")
        || low.contains("(skit)") || low.contains("[skit]")
}

fn trailing_part_number(s: &str) -> Option<&str> {
    let last = s.split_whitespace().last()?;
    if last.chars().all(|c| c.is_ascii_digit()) {
        return Some(last);
    }
    match last {
        "i" | "ii" | "iii" | "iv" | "v" => Some(last),
        _ => None,
    }
}

fn is_whole_word_prefix(shorter: &str, longer: &str) -> bool {
    if shorter.len() < 4 || shorter.len() >= longer.len() {
        return false;
    }
    longer.starts_with(shorter) && longer.as_bytes().get(shorter.len()) == Some(&b' ')
}

struct DedupEntry {
    track: TrackItem,
    title: ParsedTitle,
    artists: Vec<String>,
    is_seed: bool,
    is_preferred: bool,
}

fn is_same_song(a: &DedupEntry, b: &DedupEntry) -> bool {
    if a.title.variants != b.title.variants {
        return false;
    }

    // Never merge explicitly numbered parts like "Part 1" vs "Part 2"
    if let (Some(na), Some(nb)) = (
        trailing_part_number(&a.title.full),
        trailing_part_number(&b.title.full),
    ) {
        if na != nb {
            return false;
        }
    }

    if !artists_match_any(&a.artists, &b.artists) {
        return false;
    }

    let dur_a = a.track.duration_sec;
    let dur_b = b.track.duration_sec;

    // 1. Exact full normalized title (duration-independent: videos often have long intros/outros)
    if !a.title.full.is_empty() && a.title.full == b.title.full {
        return true;
    }

    // 2. Exact core title (parentheticals stripped, catches "(Visualizer)" vs "(INTERLUDE)" or "(Noches de Salón)")
    if !a.title.core.is_empty() && a.title.core == b.title.core {
        // Keep short album intros/outros/skits (< 90s) distinct from full-length songs (> 120s)
        let one_is_short_skit = (has_short_skit_tag(&a.track.title) && dur_a > 0 && dur_a < 90 && dur_b > 120)
            || (has_short_skit_tag(&b.track.title) && dur_b > 0 && dur_b < 90 && dur_a > 120);
        if one_is_short_skit {
            return false;
        }
        return true;
    }

    // 3. Whole-word prefix containment on core title with close duration (catches trailing upload labels)
    let (shorter, longer) = if a.title.core.len() <= b.title.core.len() {
        (a.title.core.as_str(), b.title.core.as_str())
    } else {
        (b.title.core.as_str(), a.title.core.as_str())
    };
    if is_whole_word_prefix(shorter, longer) && dur_a > 0 && dur_b > 0 && dur_a.abs_diff(dur_b) <= 12 {
        return true;
    }

    false
}

fn should_replace_entry(existing: &DedupEntry, candidate: &DedupEntry) -> bool {
    if existing.is_seed {
        return false;
    }
    if candidate.is_seed {
        return true;
    }
    if candidate.is_preferred != existing.is_preferred {
        return candidate.is_preferred;
    }
    if candidate.title.is_noisy != existing.title.is_noisy {
        return !candidate.title.is_noisy;
    }
    if candidate.artists.len() != existing.artists.len() {
        return candidate.artists.len() > existing.artists.len();
    }
    let cd = candidate.track.duration_sec;
    let ed = existing.track.duration_sec;
    cd > 0 && ed > 0 && cd < ed
}

fn parse_up_next_panels(data: &serde_json::Value, playlist_id: Option<&str>) -> Vec<(TrackItem, bool)> {
    let mut candidates = Vec::new();
    let mut panels = Vec::new();
    collect_by_key(data, "playlistPanelVideoRenderer", &mut panels);

    for p in panels {
        let vid = p
            .get("videoId")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string();
        if vid.is_empty() {
            continue;
        }
        let title = runs_text(p.get("title"));
        let artist_line = runs_text(p.get("shortBylineText"));
        let artist = artist_line
            .split('•')
            .next()
            .unwrap_or(&artist_line)
            .trim()
            .to_string();
        let duration = runs_text(p.get("lengthText"));
        let thumbnail = best_thumb(p.get("thumbnail"));
        let preferred = is_preferred_audio_track(p);
        candidates.push((
            TrackItem {
                video_id: vid,
                title,
                artist,
                album: String::new(),
                thumbnail,
                duration_sec: parse_duration_sec(&duration),
                duration,
                playlist_id: playlist_id.map(|s| s.to_string()),
            },
            preferred,
        ));
    }
    candidates
}

fn build_dedup_entry(track: TrackItem, is_seed: bool, is_preferred: bool) -> DedupEntry {
    let initial_artists = normalize_artist_tokens(&track.artist);
    let mut title = parse_canonical_title(&track.title, &initial_artists);
    let mut artists = initial_artists;
    artists.append(&mut title.extra_artists);
    artists.sort();
    artists.dedup();

    DedupEntry {
        track,
        title,
        artists,
        is_seed,
        is_preferred,
    }
}

fn dedup_against_existing(existing: &[TrackItem], candidates: Vec<(TrackItem, bool)>) -> Vec<TrackItem> {
    let mut seen_ids: HashSet<String> = existing.iter().map(|t| t.video_id.clone()).collect();
    let existing_entries: Vec<DedupEntry> = existing
        .iter()
        .cloned()
        .map(|t| build_dedup_entry(t, true, true))
        .collect();
    let mut added: Vec<DedupEntry> = Vec::with_capacity(candidates.len());

    for (track, is_preferred) in candidates {
        if !seen_ids.insert(track.video_id.clone()) {
            continue;
        }
        let candidate = build_dedup_entry(track, false, is_preferred);
        if !candidate.title.core.is_empty() && !candidate.artists.is_empty() {
            if existing_entries.iter().any(|e| is_same_song(e, &candidate)) {
                continue;
            }
            if let Some(dup_idx) = added.iter().position(|e| is_same_song(e, &candidate)) {
                if should_replace_entry(&added[dup_idx], &candidate) {
                    added[dup_idx] = candidate;
                }
                continue;
            }
        }
        added.push(candidate);
    }

    added.into_iter().map(|e| e.track).collect()
}

fn dedup_tracks(candidates: Vec<(TrackItem, bool)>, seed_video_id: Option<&str>) -> Vec<TrackItem> {
    let mut entries: Vec<DedupEntry> = Vec::with_capacity(candidates.len());
    let mut seen_ids: HashSet<String> = HashSet::new();

    for (track, is_preferred) in candidates {
        if !seen_ids.insert(track.video_id.clone()) {
            continue;
        }
        let is_seed = seed_video_id
            .map(|sid| !sid.is_empty() && sid == track.video_id)
            .unwrap_or(false);
        let candidate = build_dedup_entry(track, is_seed, is_preferred);

        if !candidate.title.core.is_empty() && !candidate.artists.is_empty() {
            if let Some(dup_idx) = entries.iter().position(|e| is_same_song(e, &candidate)) {
                if should_replace_entry(&entries[dup_idx], &candidate) {
                    entries[dup_idx] = candidate;
                }
                continue;
            }
        }

        entries.push(candidate);
    }

    entries.into_iter().map(|e| e.track).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(id: &str, title: &str, artist: &str, dur: &str) -> TrackItem {
        TrackItem {
            video_id: id.to_string(),
            title: title.to_string(),
            artist: artist.to_string(),
            album: String::new(),
            thumbnail: String::new(),
            duration: dur.to_string(),
            duration_sec: parse_duration_sec(dur),
            playlist_id: None,
        }
    }

    #[test]
    fn dedups_swapped_artist_order_and_prefers_seed() {
        let items = vec![
            (mk("a", "CARENCIAS DE CORDURA", "Yami Safdie y Milo j", "2:58"), true),
            (mk("b", "CARENCIAS DE CORDURA", "Milo j y Yami Safdie", "2:59"), false),
        ];
        let res = dedup_tracks(items, Some("b"));
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].video_id, "b");
    }

    #[test]
    fn dedups_video_and_prefers_official_audio() {
        let items = vec![
            (mk("vid", "MIRÁ MAMÁ", "WOS", "3:11"), false),
            (mk("atv", "MIRÁ MAMÁ", "WOS", "2:50"), true),
            (mk("v2", "Sin Drama", "Dani Ribba y Trueno", "3:00"), false),
            (mk("a2", "Sin Drama", "Dani Ribba y Trueno", "2:52"), true),
        ];
        let res = dedup_tracks(items, None);
        assert_eq!(res.len(), 2);
        assert_eq!(res[0].video_id, "atv");
        assert_eq!(res[1].video_id, "a2");
    }

    #[test]
    fn dedups_long_music_videos_artist_title_prefix_and_tema() {
        let items = vec![
            (mk("avos_vid", "A VOS", "Milo j", "3:58"), true),
            (mk("avos_aud", "A VOS", "Milo j", "2:37"), true),
            (mk("tola_vid", "LA TOLA Y EL VELERO", "Milo j", "4:16"), true),
            (mk("tola_aud", "LA TOLA Y EL VELERO", "Milo j y Morad", "3:31"), true),
            (
                mk("bsas_noisy", "11. c n d, fede guelmos - lo grande que es buenos aires", "Fede Guelmos", "2:00"),
                true,
            ),
            (mk("bsas_clean", "lo grande que es buenos aires", "C n d y Fede Guelmos", "2:01"), true),
            (mk("der_long", "El Derrumbe", "Enjambre", "9:04"), true),
            (mk("der_short", "El Derrumbe (Noches de Salón)", "Enjambre", "4:18"), true),
            (mk("mitad_vid", "Mi Otra Mitad", "DannyLux", "4:05"), true),
            (mk("mitad_aud", "Mi Otra Mitad", "DannyLux", "2:51"), true),
            (mk("ed_1", "Fuentes de Ortiz", "Ed Maverick - Tema", "3:27"), false),
            (mk("ed_2", "Fuentes de Ortiz", "Ed Maverick", "3:27"), true),
        ];
        let res = dedup_tracks(items, None);
        let ids: Vec<&str> = res.iter().map(|t| t.video_id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["avos_aud", "tola_aud", "bsas_clean", "der_short", "mitad_aud", "ed_2"]
        );
    }

    #[test]
    fn dedups_artist_typo_and_partial_collab_credits() {
        let items = vec![
            (mk("ya_vid", "Ya", "Daniel Sabaterr y Flavio", "3:16"), false),
            (mk("ya_atv", "Ya", "Flavio y Daniel Sabater", "3:18"), true),
            (mk("est_1", "Estimulos", "KNAK", "2:15"), true),
            (mk("est_2", "Estimulos", "Fosse y Knak", "2:15"), true),
            (mk("solo_1", "Track", "Daniel Sabaterr", "3:00"), false),
            (mk("solo_2", "Track", "Daniel Sabater", "3:01"), true),
            (mk("other_1", "Home", "Edward Sharpe", "5:03"), true),
            (mk("other_2", "Home", "Michael Buble", "3:45"), true),
        ];
        let res = dedup_tracks(items, None);
        let ids: Vec<&str> = res.iter().map(|t| t.video_id.as_str()).collect();
        assert_eq!(ids, vec!["ya_atv", "est_2", "solo_2", "other_1", "other_2"]);
    }

    #[test]
    fn dedups_track_number_prefix_and_parenthetical_labels() {
        let items = vec![
            (mk("mami_vis", "MAMI 100PRE SABE (Visualizer)", "Alvaro Diaz y Nsqk", "2:19"), false),
            (mk("mami_int", "MAMI 100PRE SABE (INTERLUDE)", "Alvaro Diaz y Nsqk", "2:18"), true),
            (mk("nmq_num", "6. NO ME QUIERO IR [Obsesión]", "Claudia Soria", "2:56"), true),
            (mk("nmq_clean", "NO ME QUIERO IR (Obsesión)", "Claudia Soria", "2:55"), true),
            (mk("rand_1", "Midnight", "Artist A", "3:00"), false),
            (mk("rand_2", "Midnight (Album Cut)", "Artist A", "3:01"), true),
            (mk("daisy_num", "4 Daisy", "rusowsky", "3:55"), true),
            (mk("daisy_plain", "Daisy", "rusowsky", "3:55"), true),
            (mk("pt_1", "Interlude Pt 1", "Artist B", "2:00"), true),
            (mk("pt_2", "Interlude Pt 2", "Artist B", "2:01"), true),
            (mk("intro_short", "Echoes (Intro)", "Artist C", "0:45"), true),
            (mk("intro_full", "Echoes", "Artist C", "3:20"), true),
        ];
        let res = dedup_tracks(items, None);
        let ids: Vec<&str> = res.iter().map(|t| t.video_id.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "mami_int",
                "nmq_clean",
                "rand_2",
                "daisy_num",
                "daisy_plain",
                "pt_1",
                "pt_2",
                "intro_short",
                "intro_full",
            ]
        );
    }

    #[test]
    fn dedups_quoted_artist_alias_and_extends_without_duplicates() {
        let items = vec![
            (mk("sol_1", "Un Sol Con Corazón", "Adan Jodorowsky \"Adanowsky\"", "4:05"), true),
            (mk("sol_2", "Un Sol Con Corazón", "Adanowsky & Adan Jodorowsky", "2:54"), true),
        ];
        let res = dedup_tracks(items, None);
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].video_id, "sol_2");

        let more = vec![
            (mk("sol_3", "Un Sol Con Corazón", "Adanowsky", "2:54"), true),
            (mk("new_1", "Segundo Tema", "Enjambre", "3:23"), true),
            (mk("new_2", "Segundo Tema", "Enjambre", "3:40"), false),
        ];
        let appended = dedup_against_existing(&res, more);
        assert_eq!(appended.len(), 1);
        assert_eq!(appended[0].video_id, "new_1");
    }

    #[test]
    fn dedups_feat_and_noise_tags_while_keeping_live_and_remix() {
        let items = vec![
            (mk("1", "Levitating (Official Video)", "Dua Lipa - Topic", "3:50"), false),
            (mk("2", "Levitating", "Dua Lipa", "3:23"), true),
            (mk("3", "Levitating (feat. DaBaby)", "Dua Lipa", "3:23"), true),
            (mk("4", "Levitating", "Dua Lipa & DaBaby", "3:24"), false),
            (mk("5", "Levitating (Live)", "Dua Lipa", "4:18"), true),
            (mk("6", "Levitating (Remix)", "Dua Lipa", "3:40"), true),
        ];
        let res = dedup_tracks(items, None);
        let ids: Vec<&str> = res.iter().map(|t| t.video_id.as_str()).collect();
        assert_eq!(ids, vec!["3", "5", "6"]);
    }

    #[test]
    fn merges_and_expires_cookies_and_extracts_sapisid() {
        let initial = "SAPISID=old_sap; __Secure-1PSIDTS=old_ts; __Secure-3PAPISID=fb_sap; KEEP=1";
        let set_cookies = vec![
            "__Secure-1PSIDTS=new_ts; Path=/; Secure".to_string(),
            "SAPISID=new_sap; Path=/; Secure".to_string(),
            "KEEP=gone; Max-Age=0; Path=/".to_string(),
            "EXTRA=val; Path=/".to_string(),
        ];
        let merged = merge_set_cookies(initial, &set_cookies);
        assert_eq!(
            merged,
            "SAPISID=new_sap; __Secure-1PSIDTS=new_ts; __Secure-3PAPISID=fb_sap; EXTRA=val"
        );
        assert_eq!(extract_sapisid(&merged).as_deref(), Some("new_sap"));
        assert_eq!(
            extract_sapisid("__Secure-3PAPISID=fb_only; SID=abc").as_deref(),
            Some("fb_only")
        );
    }
}
