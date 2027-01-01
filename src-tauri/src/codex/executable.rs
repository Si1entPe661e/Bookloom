use super::WireError;
use std::{
    collections::HashSet,
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
};

// npm installs a `codex.cmd` launcher on Windows.
const WINDOWS_NAMES: &[&str] = &["codex.exe", "codex.cmd"];
fn executable_names() -> &'static [&'static str] {
    if cfg!(windows) {
        WINDOWS_NAMES
    } else {
        &["codex"]
    }
}
fn home_dir() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}
fn version_key(dir: &Path) -> Vec<u64> {
    dir.file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default()
        .trim_start_matches('v')
        .split('.')
        .map(|part| part.parse().unwrap_or(0))
        .collect()
}
/// PATH entries followed by common install folders. Apps opened from Finder
/// receive only /usr/bin:/bin:/usr/sbin:/sbin.
fn search_dirs(path: Option<&OsStr>, home: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = path
        .map(|paths| std::env::split_paths(paths).collect())
        .unwrap_or_default();
    if let Some(home) = home {
        for folder in [".local/bin", ".npm-global/bin", "AppData/Roaming/npm"] {
            dirs.push(home.join(folder));
        }
        if !cfg!(windows) {
            for folder in [".volta/bin", ".bun/bin"] {
                dirs.push(home.join(folder));
            }
            let mut versions: Vec<PathBuf> = std::fs::read_dir(home.join(".nvm/versions/node"))
                .map(|rows| {
                    rows.filter_map(|row| row.ok().map(|row| row.path()))
                        .collect()
                })
                .unwrap_or_default();
            versions.sort_by_key(|dir| std::cmp::Reverse(version_key(dir)));
            dirs.extend(versions.into_iter().map(|dir| dir.join("bin")));
        }
    }
    if !cfg!(windows) {
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    let mut seen = HashSet::new();
    dirs.retain(|dir| !dir.as_os_str().is_empty() && seen.insert(dir.clone()));
    dirs
}
/// PATH for the CLI, starting with its own folder so an npm launcher
/// (`#!/usr/bin/env node`) finds the Node installed beside it.
fn child_path(executable: &Path, dirs: &[PathBuf]) -> Option<OsString> {
    let parent = executable
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty());
    std::env::join_paths(
        parent.into_iter().chain(
            dirs.iter()
                .map(PathBuf::as_path)
                .filter(|dir| Some(*dir) != parent),
        ),
    )
    .ok()
}
fn locate(
    requested: Option<String>,
    dirs: &[PathBuf],
    names: &[&str],
) -> Result<String, WireError> {
    if let Some(path) = requested.filter(|path| !path.trim().is_empty()) {
        if PathBuf::from(&path).is_file() {
            return Ok(path);
        }
        return Err(WireError::new(
            "notInstalled",
            "Codex 路径不存在，请重新选择可执行文件。",
        ));
    }
    for root in dirs {
        for name in names {
            let path = root.join(name);
            if path.is_file() {
                return Ok(path.to_string_lossy().into_owned());
            }
        }
    }
    Err(WireError::new(
        "notInstalled",
        "未找到 Codex，请安装后连接，或填写可执行文件路径。",
    ))
}
pub(super) fn executable(requested: Option<String>) -> Result<String, WireError> {
    locate(
        requested,
        &search_dirs(std::env::var_os("PATH").as_deref(), home_dir().as_deref()),
        executable_names(),
    )
}

pub(super) fn path_for(executable: &Path) -> Option<OsString> {
    child_path(
        executable,
        &search_dirs(std::env::var_os("PATH").as_deref(), home_dir().as_deref()),
    )
}

#[cfg(test)]
mod tests {
    use super::super::chrono_id;
    use super::*;
    #[test]
    fn does_not_accept_missing_executables() {
        assert_eq!(
            executable(Some("/missing/bookloom/codex".into()))
                .unwrap_err()
                .code,
            "notInstalled"
        );
    }
    fn temp_home() -> PathBuf {
        let home = std::env::temp_dir().join(format!(
            "bookloom-home-test-{}-{}",
            std::process::id(),
            chrono_id()
        ));
        std::fs::create_dir_all(&home).unwrap();
        home
    }
    #[test]
    #[cfg(unix)]
    fn finds_package_manager_installs_with_the_minimal_finder_path() {
        let home = temp_home();
        let old = home.join(".nvm/versions/node/v9.11.2/bin");
        let new = home.join(".nvm/versions/node/v18.20.1/bin");
        for dir in [&old, &new] {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(dir.join("codex"), "").unwrap();
        }
        let dirs = search_dirs(
            Some(OsStr::new("/usr/bin:/bin:/usr/sbin:/sbin")),
            Some(&home),
        );
        assert_eq!(dirs[0], PathBuf::from("/usr/bin"));
        for common in ["/opt/homebrew/bin", "/usr/local/bin"] {
            assert!(
                dirs.contains(&PathBuf::from(common)),
                "{common} is searched"
            );
        }
        assert_eq!(
            locate(None, &dirs, &["codex"]).unwrap(),
            new.join("codex").to_string_lossy()
        );
        // The child gets the same folders, starting with the one holding Codex,
        // so an npm `#!/usr/bin/env node` launcher finds its Node.
        let path = child_path(&new.join("codex"), &dirs).expect("child PATH");
        let entries: Vec<PathBuf> = std::env::split_paths(&path).collect();
        assert_eq!(entries[0], new);
        assert!(entries.contains(&PathBuf::from("/opt/homebrew/bin")));
        assert!(entries.contains(&PathBuf::from("/usr/bin")));
        assert_eq!(entries.iter().filter(|e| **e == new).count(), 1);
        let _ = std::fs::remove_dir_all(&home);
    }
    #[test]
    fn finds_windows_npm_command_shims() {
        let home = temp_home();
        let npm = home.join("AppData/Roaming/npm");
        std::fs::create_dir_all(&npm).unwrap();
        std::fs::write(npm.join("codex.cmd"), "").unwrap();
        let dirs = search_dirs(None, Some(&home));
        assert_eq!(
            locate(None, &dirs, WINDOWS_NAMES).unwrap(),
            npm.join("codex.cmd").to_string_lossy()
        );
        std::fs::write(npm.join("codex.exe"), "").unwrap();
        assert_eq!(
            locate(None, &dirs, WINDOWS_NAMES).unwrap(),
            npm.join("codex.exe").to_string_lossy()
        );
        let _ = std::fs::remove_dir_all(&home);
    }
}
