use super::*;
use serde_json::json;

const HASH: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

fn feed(tag: &str, name: &str, digest: serde_json::Value) -> serde_json::Value {
    json!({
        "tag_name": tag,
        "assets": [
            {"name": "notes.txt", "size": 1, "browser_download_url": "https://example.test/n"},
            {"name": name, "size": 42, "digest": digest, "browser_download_url": "https://example.test/d"}
        ]
    })
}

#[test]
fn versions_compare_by_number() {
    assert!(newer("0.10.0", "0.9.9"));
    assert!(newer("1.0.0", "0.99.99"));
    assert!(!newer("0.2.0", "0.2.0"));
    assert!(!newer("0.1.9", "0.2.0"));
    assert!(!newer("0.3.0-beta", "0.2.0"));
    assert!(!newer("0.3", "0.2.0"));
}

#[test]
fn a_release_counts_once_its_image_and_checksum_are_there() {
    let digest = json!(format!("sha256:{HASH}"));
    assert_eq!(
        parse_release(&feed("v0.2.0", "Bookloom-0.2.0.dmg", digest.clone())),
        Some(Release {
            version: "0.2.0".into(),
            url: "https://example.test/d".into(),
            size: 42,
            sha256: HASH.into(),
        })
    );
    for unusable in [
        feed("v0.2.0", "Bookloom-0.1.0.dmg", digest.clone()),
        feed("v0.2.0", "Bookloom-0.2.0.dmg", json!(null)),
        feed("v0.2.0", "Bookloom-0.2.0.dmg", json!("sha256:12")),
        feed("nightly", "Bookloom-nightly.dmg", digest),
        json!({"message": "Not Found"}),
    ] {
        assert_eq!(parse_release(&unusable), None, "{unusable}");
    }
}

#[cfg(target_os = "macos")]
mod with_a_disk_image {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    use std::process::Command;
    use std::sync::{Arc, OnceLock};

    const ID: &str = "studio.bookloom.desktop.test";

    fn sh(program: &str, args: &[&str]) {
        let output = Command::new(program).args(args).output().unwrap();
        assert!(output.status.success(), "{program} {args:?}: {output:?}");
    }

    /// A signed app that says which version it is.
    fn make_app(at: &Path, version: &str) {
        let macos = at.join("Contents/MacOS");
        fs::create_dir_all(&macos).unwrap();
        fs::write(
            macos.join("bookloom"),
            format!("#!/bin/sh\necho {version}\n"),
        )
        .unwrap();
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>{ID}</string>
<key>CFBundleExecutable</key><string>bookloom</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>{version}</string>
</dict></plist>"#
        );
        fs::write(at.join("Contents/Info.plist"), plist).unwrap();
        let at = at.to_string_lossy();
        sh("/bin/chmod", &["-R", "755", &at]);
        sh("/usr/bin/codesign", &["--force", "--sign", "-", &at]);
    }

    fn version_of(app: &Path) -> String {
        let program = fs::read_to_string(app.join("Contents/MacOS/bookloom")).unwrap();
        program.lines().nth(1).unwrap().replace("echo ", "")
    }

    /// The disk image of version 0.2.0, made once for all tests.
    fn image() -> &'static [u8] {
        static IMAGE: OnceLock<Vec<u8>> = OnceLock::new();
        IMAGE.get_or_init(|| {
            let dir = tempfile::tempdir().unwrap();
            make_app(&dir.path().join("stage").join(APP), "0.2.0");
            let from = dir.path().join("stage");
            let to = dir.path().join("image.dmg");
            let (from, to) = (from.to_string_lossy(), to.to_string_lossy());
            let options = [
                "create", "-quiet", "-volname", "Bookloom", "-format", "ULFO",
            ];
            let args = [&options[..], &["-srcfolder", &from, &to]].concat();
            sh("/usr/bin/hdiutil", &args);
            fs::read(&*to).unwrap()
        })
    }

    struct Server {
        url: String,
        ranges: Arc<Mutex<Vec<String>>>,
    }

    /// Answers `/feed` with a release and `/image` with its disk image. Each
    /// number in `cuts` closes one download after that many bytes.
    fn serve(version: &str, digest: String, cuts: Vec<usize>) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let ranges = Arc::new(Mutex::new(Vec::new()));
        let release = json!({
            "tag_name": format!("v{version}"),
            "assets": [{
                "name": image_name(version),
                "size": image().len(),
                "digest": format!("sha256:{digest}"),
                "browser_download_url": format!("{url}/image")
            }]
        })
        .to_string();
        let seen = ranges.clone();
        std::thread::spawn(move || {
            let mut cuts = cuts.into_iter();
            for stream in listener.incoming().flatten() {
                let mut lines = BufReader::new(&stream).lines().map_while(Result::ok);
                let path = lines.next().unwrap_or_default();
                let range = lines.take_while(|line| !line.is_empty()).find_map(|line| {
                    Some(line.to_lowercase().strip_prefix("range: ")?.to_string())
                });
                let mut out = &stream;
                if path.contains("/feed") {
                    let length = release.len();
                    let _ = write!(out, "HTTP/1.1 200 OK\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n{release}");
                    continue;
                }
                let from: usize = range
                    .as_deref()
                    .and_then(|range| {
                        range
                            .strip_prefix("bytes=")?
                            .strip_suffix('-')?
                            .parse()
                            .ok()
                    })
                    .unwrap_or(0);
                seen.lock().unwrap().push(range.unwrap_or_default());
                let status = if from > 0 {
                    "206 Partial Content"
                } else {
                    "200 OK"
                };
                let body = &image()[from..];
                let length = body.len();
                let _ = write!(
                    out,
                    "HTTP/1.1 {status}\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n"
                );
                let _ = out.write_all(&body[..cuts.next().unwrap_or(length).min(length)]);
            }
        });
        Server { url, ranges }
    }

    fn image_hash() -> String {
        format!("{:x}", Sha256::digest(image()))
    }

    /// Bookloom 0.1.0, installed in a folder of its own.
    fn installed(dir: &Path, server: &Server) -> (Updater, PathBuf, Arc<Mutex<Vec<State>>>) {
        let dir = dir.canonicalize().unwrap();
        let bundle = dir.join("Applications").join(APP);
        make_app(&bundle, "0.1.0");
        let states = Arc::new(Mutex::new(Vec::new()));
        let seen = states.clone();
        let updater = Updater {
            current: "0.1.0".into(),
            identifier: ID.into(),
            feed: format!("{}/feed", server.url),
            bundle: Some(bundle.clone()),
            room: dir.join("Caches/updates"),
            client: client(reqwest::Client::builder().no_proxy(), "0.1.0"),
            state: Mutex::new(State::Idle),
            staged: Mutex::new(None),
            working: tokio::sync::Mutex::new(()),
            notify: Box::new(move |state| seen.lock().unwrap().push(state.clone())),
        };
        (updater, bundle, states)
    }

    fn ready() -> State {
        let version = "0.2.0".into();
        State::Ready { version }
    }

    #[tokio::test]
    async fn a_newer_release_is_downloaded_and_takes_the_place_of_the_app() {
        let server = serve("0.2.0", image_hash(), vec![]);
        let dir = tempfile::tempdir().unwrap();
        let (updater, bundle, states) = installed(dir.path(), &server);
        updater.check().await;
        assert_eq!(updater.state(), ready());
        let states = states.lock().unwrap().clone();
        assert_eq!(states[0], State::Checking);
        assert!(states.contains(&State::Downloading {
            version: "0.2.0".into(),
            percent: 100
        }));
        // Nothing changes until the user agrees or quits.
        assert_eq!(version_of(&bundle), "0.1.0");
        assert!(updater.swap());
        assert_eq!(version_of(&bundle), "0.2.0");
        assert!(!updater.swap());
        // The next start removes the old app and the download.
        let next = Updater {
            current: "0.2.0".into(),
            ..updater
        };
        next.clean();
        assert_eq!(fs::read_dir(&next.room).unwrap().count(), 0);
        next.check().await;
        assert_eq!(next.state(), State::Latest);
    }

    #[tokio::test]
    async fn an_interrupted_download_continues_where_it_stopped() {
        let server = serve("0.2.0", image_hash(), vec![5000]);
        let dir = tempfile::tempdir().unwrap();
        let (updater, _, _) = installed(dir.path(), &server);
        updater.check().await;
        assert_eq!(updater.state(), ready());
        assert_eq!(*server.ranges.lock().unwrap(), ["", "bytes=5000-"]);
    }

    #[tokio::test]
    async fn a_download_that_does_not_match_its_checksum_is_thrown_away() {
        let server = serve("0.2.0", HASH.into(), vec![]);
        let dir = tempfile::tempdir().unwrap();
        let (updater, bundle, _) = installed(dir.path(), &server);
        updater.check().await;
        assert!(matches!(updater.state(), State::Failed { .. }));
        assert!(!updater.swap());
        assert_eq!(version_of(&bundle), "0.1.0");
        assert_eq!(fs::read_dir(&updater.room).unwrap().count(), 0);
    }

    // The release says 0.3.0 while the app inside its image is 0.2.0.
    #[tokio::test]
    async fn an_image_with_another_version_is_not_installed() {
        let server = serve("0.3.0", image_hash(), vec![]);
        let dir = tempfile::tempdir().unwrap();
        let (updater, bundle, _) = installed(dir.path(), &server);
        updater.check().await;
        assert!(matches!(updater.state(), State::Failed { .. }));
        assert!(!updater.swap());
        assert_eq!(version_of(&bundle), "0.1.0");
    }

    #[tokio::test]
    async fn an_app_that_cannot_replace_itself_only_points_to_the_download() {
        let server = serve("0.2.0", image_hash(), vec![]);
        let dir = tempfile::tempdir().unwrap();
        let (mut updater, bundle, _) = installed(dir.path(), &server);
        let folder = bundle.parent().unwrap().to_string_lossy().into_owned();
        sh("/bin/chmod", &["555", &folder]);
        updater.check().await;
        sh("/bin/chmod", &["755", &folder]);
        assert!(matches!(updater.state(), State::Manual { .. }));
        updater.bundle = None;
        updater.check().await;
        assert!(matches!(updater.state(), State::Manual { .. }));
        assert!(server.ranges.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_prepared_version_stays_ready_when_a_later_check_fails() {
        let server = serve("0.2.0", image_hash(), vec![]);
        let dir = tempfile::tempdir().unwrap();
        let (mut updater, _, _) = installed(dir.path(), &server);
        updater.check().await;
        updater.feed = "http://127.0.0.1:9/feed".into();
        updater.check().await;
        assert_eq!(updater.state(), ready());
    }
}
