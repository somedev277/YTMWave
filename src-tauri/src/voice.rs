use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceLevelPayload {
    pub l: f32,
    pub p: f32,
    pub b: [f32; 5],
}

#[derive(Clone)]
pub struct VoiceMeterHandle {
    child: Arc<Mutex<Option<Child>>>,
    stopped: Arc<AtomicBool>,
}

impl Default for VoiceMeterHandle {
    fn default() -> Self {
        Self::new()
    }
}

impl VoiceMeterHandle {
    pub fn new() -> Self {
        Self {
            child: Arc::new(Mutex::new(None)),
            stopped: Arc::new(AtomicBool::new(false)),
        }
    }

    fn locate_helper() -> Option<PathBuf> {
        let mut candidates = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("ytmwave-voice-meter.exe"));
                candidates.push(dir.join("bin").join("ytmwave-voice-meter.exe"));
            }
        }
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("src-tauri").join("bin").join("ytmwave-voice-meter.exe"));
            candidates.push(cwd.join("bin").join("ytmwave-voice-meter.exe"));
        }
        candidates.into_iter().find(|p| p.exists())
    }

    pub fn start(&self, app: AppHandle) {
        self.stopped.store(false, Ordering::SeqCst);
        let child_slot = self.child.clone();
        let stopped = self.stopped.clone();

        tauri::async_runtime::spawn(async move {
            let mut retries = 0u32;
            while !stopped.load(Ordering::SeqCst) && retries < 6 {
                let Some(helper) = Self::locate_helper() else {
                    return;
                };
                let mut cmd = Command::new(helper);
                cmd.stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null());
                #[cfg(windows)]
                {
                    cmd.creation_flags(CREATE_NO_WINDOW);
                }

                let Ok(mut child) = cmd.spawn() else {
                    retries += 1;
                    tokio::time::sleep(Duration::from_millis(1200)).await;
                    continue;
                };
                let Some(stdout) = child.stdout.take() else {
                    let _ = child.start_kill();
                    retries += 1;
                    continue;
                };

                if let Ok(mut guard) = child_slot.lock() {
                    if let Some(mut prev) = guard.take() {
                        let _ = prev.start_kill();
                    }
                    *guard = Some(child);
                }

                let mut lines = BufReader::new(stdout).lines();
                let mut got_any = false;
                while let Ok(Some(line)) = lines.next_line().await {
                    if stopped.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Ok(payload) = serde_json::from_str::<VoiceLevelPayload>(line.trim()) {
                        got_any = true;
                        let _ = app.emit_to("main", "voice-level", payload);
                    }
                }

                if stopped.load(Ordering::SeqCst) {
                    break;
                }
                if got_any {
                    retries = 0;
                } else {
                    retries += 1;
                }
                tokio::time::sleep(Duration::from_millis(1000)).await;
            }
        });
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.start_kill();
            }
        }
    }
}
