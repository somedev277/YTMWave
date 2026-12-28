use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_sec: f64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult {
    pub synced: bool,
    pub lines: Vec<LyricLine>,
}

#[derive(Clone)]
pub struct LyricsClient {
    http: reqwest::Client,
    cache: Arc<RwLock<HashMap<String, LyricsResult>>>,
}

impl LyricsClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent("YTMWave/1.0")
            .timeout(std::time::Duration::from_secs(8))
            .build()
            .expect("lyrics client");
        Self {
            http,
            cache: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn fetch(&self, title: &str, artist: &str, duration_sec: Option<u32>) -> LyricsResult {
        let clean_title = title.trim();
        let clean_artist = artist.trim();
        if clean_title.is_empty() {
            return LyricsResult {
                synced: false,
                lines: Vec::new(),
            };
        }
        let key = format!("{}::{}", clean_title.to_lowercase(), clean_artist.to_lowercase());
        {
            let guard = self.cache.read().await;
            if let Some(hit) = guard.get(&key) {
                return hit.clone();
            }
        }

        let mut url = format!(
            "https://lrclib.net/api/get?track_name={}&artist_name={}",
            urlencoding::encode(clean_title),
            urlencoding::encode(clean_artist)
        );
        if let Some(d) = duration_sec {
            if d > 0 {
                url.push_str(&format!("&duration={}", d));
            }
        }

        let result = match self.http.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => resp
                .json::<serde_json::Value>()
                .await
                .ok()
                .map(parse_lrclib_entry)
                .unwrap_or(LyricsResult {
                    synced: false,
                    lines: Vec::new(),
                }),
            _ => self.search_fallback(clean_title, clean_artist).await,
        };

        let mut guard = self.cache.write().await;
        if guard.len() > 64 {
            guard.clear();
        }
        guard.insert(key, result.clone());
        result
    }

    async fn search_fallback(&self, title: &str, artist: &str) -> LyricsResult {
        let url = format!(
            "https://lrclib.net/api/search?q={}",
            urlencoding::encode(&format!("{} {}", title, artist))
        );
        if let Ok(resp) = self.http.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(arr) = resp.json::<Vec<serde_json::Value>>().await {
                    if let Some(best) = arr.iter().find(|e| e.get("syncedLyrics").and_then(|v| v.as_str()).is_some())
                        .or_else(|| arr.first())
                    {
                        return parse_lrclib_entry(best.clone());
                    }
                }
            }
        }
        LyricsResult {
            synced: false,
            lines: Vec::new(),
        }
    }
}

fn parse_lrclib_entry(val: serde_json::Value) -> LyricsResult {
    if let Some(synced) = val.get("syncedLyrics").and_then(|v| v.as_str()) {
        let lines = parse_lrc(synced);
        if !lines.is_empty() {
            return LyricsResult {
                synced: true,
                lines,
            };
        }
    }
    if let Some(plain) = val.get("plainLyrics").and_then(|v| v.as_str()) {
        let lines: Vec<LyricLine> = plain
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .map(|l| LyricLine {
                time_sec: 0.0,
                text: l.to_string(),
            })
            .collect();
        return LyricsResult {
            synced: false,
            lines,
        };
    }
    LyricsResult {
        synced: false,
        lines: Vec::new(),
    }
}

fn strip_inline_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_angle = false;
    for ch in text.chars() {
        if ch == '<' {
            in_angle = true;
            continue;
        }
        if ch == '>' && in_angle {
            in_angle = false;
            continue;
        }
        if !in_angle {
            out.push(ch);
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn parse_lrc(text: &str) -> Vec<LyricLine> {
    let mut out = Vec::new();
    for line in text.lines() {
        let mut rest = line.trim();
        let mut stamps = Vec::new();
        while rest.starts_with('[') {
            let Some(end_bracket) = rest.find(']') else {
                break;
            };
            let stamp = &rest[1..end_bracket];
            if let Some((min_s, sec_s)) = stamp.split_once(':') {
                if let (Ok(min), Ok(sec)) = (min_s.parse::<f64>(), sec_s.parse::<f64>()) {
                    stamps.push(min * 60.0 + sec);
                }
            }
            rest = rest[end_bracket + 1..].trim_start();
        }
        if stamps.is_empty() {
            continue;
        }
        let body = strip_inline_tags(rest);
        for time_sec in stamps {
            out.push(LyricLine {
                time_sec,
                text: body.clone(),
            });
        }
    }
    out.sort_by(|a, b| a.time_sec.partial_cmp(&b.time_sec).unwrap_or(std::cmp::Ordering::Equal));
    out
}
