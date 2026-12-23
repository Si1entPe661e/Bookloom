//! Updates Bookloom from its GitHub releases. A release carries the disk image
//! people install by hand; the app downloads the same file, checks it against
//! the SHA-256 GitHub publishes for it, takes the app out and puts it in the
//! place of the running one, on request or when Bookloom quits.
//!
//! tauri-plugin-updater needs a signing key, a manifest and a second archive
//! for each release. One disk image per release keeps installing and updating
//! on the same file.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};

const FEED: &str = "https://api.github.com/repos/Si1entPe661e/Bookloom/releases/latest";
pub const PAGE: &str = "https://github.com/Si1entPe661e/Bookloom/releases/latest";
const APP: &str = "Bookloom.app";
const UNREACHABLE: &str = "连不上 GitHub，请检查网络后重试。";
const DAMAGED: &str = "下载的安装包不完整，请重试。";
const UNREPLACED: &str = "没能换上新版本，请从 GitHub 下载安装。";

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum State {
    Idle,
    Checking,
    Latest,
    Downloading { version: String, percent: u64 },
    Ready { version: String },
    Manual { version: String, url: String },
    Failed { message: String },
}

#[derive(Debug, PartialEq)]
struct Release {
    version: String,
    url: String,
    size: u64,
    sha256: String,
}

fn parts(version: &str) -> Option<[u64; 3]> {
    let mut numbers = version.split('.').map(|part| part.parse().ok());
    let parsed = [numbers.next()??, numbers.next()??, numbers.next()??];
    numbers.next().is_none().then_some(parsed)
}

fn newer(a: &str, b: &str) -> bool {
    matches!((parts(a), parts(b)), (Some(a), Some(b)) if a > b)
}

fn image_name(version: &str) -> String {
    format!("Bookloom-{version}.dmg")
}

/// Reads `releases/latest`. A release without its disk image or checksum is
/// still being published and doesn't count yet.
fn parse_release(json: &serde_json::Value) -> Option<Release> {
    let tag = json["tag_name"].as_str()?;
    let version = tag.strip_prefix('v').unwrap_or(tag);
    parts(version)?;
    let name = image_name(version);
    let asset = json["assets"]
        .as_array()?
        .iter()
        .find(|asset| asset["name"] == name.as_str())?;
    let sha256 = asset["digest"].as_str()?.strip_prefix("sha256:")?;
    if sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(Release {
        version: version.into(),
        url: asset["browser_download_url"].as_str()?.into(),
        size: asset["size"].as_u64()?,
        sha256: sha256.to_ascii_lowercase(),
    })
}

struct Staged {
    version: String,
    app: PathBuf,
}

pub struct Updater {
    current: String,
    identifier: String,
    feed: String,
    /// The running app. None when it runs from source or isn't a macOS app.
    bundle: Option<PathBuf>,
    /// Holds downloads between runs.
    room: PathBuf,
    client: reqwest::Client,
    state: Mutex<State>,
    staged: Mutex<Option<Staged>>,
    working: tokio::sync::Mutex<()>,
    notify: Box<dyn Fn(&State) + Send + Sync>,
}

impl Updater {
    pub fn new<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Self> {
        let handle = app.clone();
        let current = app.package_info().version.to_string();
        Ok(Self {
            identifier: app.config().identifier.clone(),
            feed: std::env::var("BOOKLOOM_FEED").unwrap_or_else(|_| FEED.into()),
            bundle: running_bundle(),
            room: app.path().app_cache_dir()?.join("updates"),
            client: client(reqwest::Client::builder(), &current),
            current,
            state: Mutex::new(State::Idle),
            staged: Mutex::new(None),
            working: tokio::sync::Mutex::new(()),
            notify: Box::new(move |state| {
                let _ = handle.emit("update-state", state);
            }),
        })
    }

    pub fn state(&self) -> State {
        self.state.lock().unwrap().clone()
    }

    fn to(&self, state: State) {
        *self.state.lock().unwrap() = state.clone();
        (self.notify)(&state);
    }

    fn ready(&self) -> Option<String> {
        let staged = self.staged.lock().unwrap();
        staged.as_ref().map(|staged| staged.version.clone())
    }

    /// Looks for a newer release and prepares it. A check that is already
    /// running is left to finish.
    pub async fn check(&self) {
        let Ok(_working) = self.working.try_lock() else {
            return;
        };
        if self.ready().is_none() {
            self.to(State::Checking);
        }
        let outcome = self.look().await;
        // A version that is ready stays ready when a later check fails.
        match (outcome, self.ready()) {
            (_, Some(version)) => self.to(State::Ready { version }),
            (Ok(state), None) => self.to(state),
            (Err(message), None) => self.to(State::Failed { message }),
        }
    }

    async fn look(&self) -> Result<State, String> {
        let request = self
            .client
            .get(&self.feed)
            .header("accept", "application/vnd.github+json")
            .timeout(Duration::from_secs(20));
        let response = request.send().await.map_err(|_| UNREACHABLE)?;
        // Nothing has been released yet.
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(State::Latest);
        }
        if !response.status().is_success() {
            let code = response.status().as_u16();
            return Err(format!("暂时无法检查更新（{code}），请稍后重试。"));
        }
        let body = response.bytes().await.map_err(|_| UNREACHABLE)?;
        let release = serde_json::from_slice(&body)
            .ok()
            .and_then(|json| parse_release(&json));
        let known = self.ready().unwrap_or_else(|| self.current.clone());
        let Some(release) = release.filter(|release| newer(&release.version, &known)) else {
            return Ok(State::Latest);
        };
        let version = release.version.clone();
        let Some(bundle) = self.bundle.as_deref().filter(|at| replaceable(at)) else {
            let url = PAGE.into();
            return Ok(State::Manual { version, url });
        };
        self.staged.lock().unwrap().take();
        let image = self.download(&release).await?;
        let app = self.unpack(bundle, &image, &version).await?;
        let staged = Staged {
            version: version.clone(),
            app,
        };
        *self.staged.lock().unwrap() = Some(staged);
        Ok(State::Ready { version })
    }

    /// Continues where an interrupted download stopped, also after a restart.
    async fn download(&self, release: &Release) -> Result<PathBuf, String> {
        let file = self.room.join(image_name(&release.version));
        fs::create_dir_all(&self.room).map_err(disk)?;
        for entry in fs::read_dir(&self.room).map_err(disk)?.flatten() {
            if entry.path() != file {
                remove(&entry.path());
            }
        }
        let mut tries = 0;
        while size_of(&file) < release.size {
            if let Err(message) = self.fetch(release, &file).await {
                tries += 1;
                if tries >= 5 {
                    return Err(message);
                }
                tokio::time::sleep(Duration::from_millis(1500 * tries)).await;
            }
        }
        if size_of(&file) == release.size && sha256(&file).map_err(disk)? == release.sha256 {
            return Ok(file);
        }
        remove(&file);
        Err(DAMAGED.into())
    }

    async fn fetch(&self, release: &Release, file: &Path) -> Result<(), String> {
        const IDLE: Duration = Duration::from_secs(30);
        let from = size_of(file);
        let mut request = self.client.get(&release.url);
        if from > 0 {
            request = request.header("range", format!("bytes={from}-"));
        }
        let sent = tokio::time::timeout(IDLE, request.send()).await;
        let mut response = sent.map_err(|_| UNREACHABLE)?.map_err(|_| UNREACHABLE)?;
        let status = response.status();
        if !status.is_success() {
            return Err(format!("下载失败（{}），请稍后重试。", status.as_u16()));
        }
        let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT;
        let mut done = if resumed { from } else { 0 };
        let mut out = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(resumed)
            .truncate(!resumed)
            .open(file)
            .map_err(disk)?;
        let mut shown = None;
        loop {
            let percent = (done * 100).checked_div(release.size).unwrap_or(0).min(100);
            if shown != Some(percent) {
                shown = Some(percent);
                let version = release.version.clone();
                self.to(State::Downloading { version, percent });
            }
            let next = tokio::time::timeout(IDLE, response.chunk()).await;
            let chunk = next.map_err(|_| UNREACHABLE)?.map_err(|_| UNREACHABLE)?;
            let Some(chunk) = chunk else {
                // Closed early; the caller asks for the rest.
                return if done < release.size {
                    Err(UNREACHABLE.into())
                } else {
                    Ok(())
                };
            };
            out.write_all(&chunk).map_err(disk)?;
            done += chunk.len() as u64;
            if done > release.size {
                return Ok(());
            }
        }
    }

    /// Takes the app out of the disk image and checks that it is this app, in
    /// the version the release names, with its signature intact.
    async fn unpack(&self, bundle: &Path, image: &Path, version: &str) -> Result<PathBuf, String> {
        let room = staging(&self.room, bundle);
        let next = room.join(APP);
        let mount = self.room.join("mount");
        fs::create_dir_all(&room).map_err(disk)?;
        fs::create_dir_all(&mount).map_err(disk)?;
        remove(&next);
        let at = mount.to_string_lossy();
        let attach = ["attach", "-quiet", "-nobrowse", "-readonly", "-noautoopen"];
        let image = image.to_string_lossy();
        let attach = [&attach[..], &["-mountpoint", &at, &image]].concat();
        run("/usr/bin/hdiutil", &attach).await?;
        let to = next.to_string_lossy();
        let from = mount.join(APP);
        let copied = run("/usr/bin/ditto", &[&from.to_string_lossy(), &to]).await;
        let _ = run("/usr/bin/hdiutil", &["detach", "-quiet", "-force", &at]).await;
        let _ = fs::remove_dir(&mount);
        copied?;
        run(
            "/usr/bin/codesign",
            &["--verify", "--deep", "--strict", &to],
        )
        .await?;
        let plist = next.join("Contents/Info.plist");
        let plist = plist.to_string_lossy();
        for (key, expected) in [
            ("CFBundleIdentifier", self.identifier.as_str()),
            ("CFBundleShortVersionString", version),
        ] {
            let found = run("/usr/bin/plutil", &["-extract", key, "raw", &plist]).await?;
            if found.trim() != expected {
                remove(&next);
                return Err(DAMAGED.into());
            }
        }
        Ok(next)
    }

    /// Puts the prepared version in the place of the running app. The old one
    /// stays where it was when that fails.
    pub fn swap(&self) -> bool {
        let Some(bundle) = &self.bundle else {
            return false;
        };
        let mut staged = self.staged.lock().unwrap();
        let Some(next) = staged.as_ref().map(|staged| staged.app.clone()) else {
            return false;
        };
        let old = next.with_file_name(format!("old-{}.app", std::process::id()));
        remove(&old);
        if fs::rename(bundle, &old).is_err() {
            return false;
        }
        if fs::rename(&next, bundle).is_err() {
            let _ = fs::rename(&old, bundle);
            return false;
        }
        *staged = None;
        true
    }

    /// Opens the app again once this process has ended.
    fn reopen(&self) {
        let Some(bundle) = &self.bundle else { return };
        const WAIT: &str = "while kill -0 \"$0\" 2>/dev/null; do sleep 0.1; done; \
                            sleep 0.3; exec /usr/bin/open -n \"$@\"";
        let mut command = std::process::Command::new("/bin/sh");
        command.args(["-c", WAIT, &std::process::id().to_string()]);
        if let Ok(feed) = std::env::var("BOOKLOOM_FEED") {
            command.args(["--env", &format!("BOOKLOOM_FEED={feed}")]);
        }
        command.arg(bundle);
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        let _ = command.spawn();
    }

    /// Removes the app an earlier update replaced and downloads that are no
    /// longer newer than this version.
    pub fn clean(&self) {
        let Some(bundle) = &self.bundle else { return };
        remove(&beside(bundle));
        for entry in fs::read_dir(&self.room).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let version = name
                .strip_prefix("Bookloom-")
                .and_then(|rest| rest.strip_suffix(".dmg"));
            let keep = version.is_some_and(|version| newer(version, &self.current));
            if !keep {
                remove(&entry.path());
            }
        }
    }
}

fn client(builder: reqwest::ClientBuilder, version: &str) -> reqwest::Client {
    builder
        .user_agent(format!("Bookloom/{version}"))
        .connect_timeout(Duration::from_secs(20))
        .build()
        .expect("the HTTP client has no custom TLS settings that could fail")
}

/// `Bookloom.app` for `Bookloom.app/Contents/MacOS/bookloom`.
fn running_bundle() -> Option<PathBuf> {
    let program = std::env::current_exe().ok()?.canonicalize().ok()?;
    let bundle = program.ancestors().nth(3)?;
    let is_app = cfg!(target_os = "macos") && bundle.extension().is_some_and(|e| e == "app");
    is_app.then(|| bundle.to_path_buf())
}

/// An app that runs from the disk image, from the place macOS moves
/// quarantined apps to, or from a folder of someone else can't be replaced.
fn replaceable(bundle: &Path) -> bool {
    let translocated = bundle.to_string_lossy().contains("/AppTranslocation/");
    !translocated && writable(bundle) && bundle.parent().is_some_and(writable)
}

#[cfg(unix)]
fn writable(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(path.as_os_str().as_bytes());
    path.is_ok_and(|path| unsafe { libc::access(path.as_ptr(), libc::W_OK) } == 0)
}
#[cfg(not(unix))]
fn writable(_: &Path) -> bool {
    false
}

fn beside(bundle: &Path) -> PathBuf {
    bundle.with_file_name(".bookloom-update")
}

/// Swapping has to be a rename, so the new app waits on the same volume.
fn staging(room: &Path, bundle: &Path) -> PathBuf {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let volume = |path: &Path| fs::metadata(path).map(|meta| meta.dev()).ok();
        if volume(room) != volume(bundle) {
            return beside(bundle);
        }
    }
    let _ = bundle;
    room.to_path_buf()
}

fn size_of(file: &Path) -> u64 {
    fs::metadata(file).map(|meta| meta.len()).unwrap_or(0)
}

fn sha256(file: &Path) -> std::io::Result<String> {
    let mut file = fs::File::open(file)?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 1 << 16];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            return Ok(format!("{:x}", hash.finalize()));
        }
        hash.update(&buffer[..read]);
    }
}

fn remove(path: &Path) {
    let _ = match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(_) => Ok(()),
    };
}

fn disk(_: std::io::Error) -> String {
    "无法保存安装包，请检查磁盘空间后重试。".into()
}

async fn run(program: &str, args: &[&str]) -> Result<String, String> {
    let output = tokio::process::Command::new(program)
        .args(args)
        .stdin(std::process::Stdio::null())
        .output()
        .await;
    match output {
        Ok(output) if output.status.success() => {
            Ok(String::from_utf8_lossy(&output.stdout).into_owned())
        }
        _ => Err(DAMAGED.into()),
    }
}

/// Checks shortly after the app opens and then every four hours.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let updater = app.state::<Updater>();
        updater.clean();
        if cfg!(debug_assertions) {
            return;
        }
        tokio::time::sleep(Duration::from_secs(8)).await;
        loop {
            updater.check().await;
            tokio::time::sleep(Duration::from_secs(4 * 3600)).await;
        }
    });
}

/// Puts the prepared version in place and restarts into it.
pub fn install<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let updater = app.state::<Updater>();
    if updater.ready().is_none() {
        return Err("新版本还没下载好，请稍后再试。".into());
    }
    if !updater.swap() {
        return Err(UNREPLACED.into());
    }
    updater.reopen();
    app.exit(0);
    Ok(())
}

#[cfg(test)]
#[path = "update_tests.rs"]
mod tests;
