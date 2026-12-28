use std::path::PathBuf;

fn main() {
    #[cfg(target_os = "windows")]
    compile_voice_meter();

    tauri_build::build();
}

#[cfg(target_os = "windows")]
fn compile_voice_meter() {
    use std::process::Command;

    println!("cargo:rerun-if-changed=src/ytmwave-voice-meter.cs");

    let manifest_dir = PathBuf::from(
        std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"),
    );
    let src = manifest_dir.join("src").join("ytmwave-voice-meter.cs");
    let out_dir = manifest_dir.join("bin");
    let out_exe = out_dir.join("ytmwave-voice-meter.exe");

    if !src.exists() {
        panic!("Missing voice meter source file: {}", src.display());
    }

    if let Err(err) = std::fs::create_dir_all(&out_dir) {
        panic!("Failed to create {}: {}", out_dir.display(), err);
    }

    let csc = find_csc().unwrap_or_else(|| {
        panic!(
            "Could not locate .NET Framework csc.exe to compile {}",
            src.display()
        )
    });

    let status = Command::new(&csc)
        .args(["/nologo", "/optimize+", "/target:exe"])
        .arg(format!("/out:{}", out_exe.display()))
        .arg(&src)
        .status()
        .unwrap_or_else(|err| panic!("Failed to run {}: {}", csc.display(), err));

    if !status.success() {
        panic!(
            "Failed to compile ytmwave-voice-meter.cs (exit code {:?})",
            status.code()
        );
    }
}

#[cfg(target_os = "windows")]
fn find_csc() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(sysroot) = std::env::var("SystemRoot").or_else(|_| std::env::var("WINDIR")) {
        let root = PathBuf::from(sysroot).join("Microsoft.NET");
        candidates.push(root.join("Framework64").join("v4.0.30319").join("csc.exe"));
        candidates.push(root.join("Framework").join("v4.0.30319").join("csc.exe"));
    }
    candidates.push(PathBuf::from("csc.exe"));

    candidates.into_iter().find(|path| {
        if path.is_absolute() {
            path.exists()
        } else {
            std::process::Command::new(path)
                .arg("/nologo")
                .arg("/?")
                .output()
                .is_ok()
        }
    })
}
