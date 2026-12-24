//! REQ-011 本地存档原生桥：只处理选择器返回的 JSON 路径，并提供有界读取与原子替换。
//!
//! @author Claude
//! @date 2026-11-17

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, PathBuf};
use tempfile::Builder;

/// 单个存档最大 16 MiB；同时限制本地读写，避免异常文件耗尽 WebView IPC 与进程内存。
const MAX_BACKUP_BYTES: usize = 16 * 1024 * 1024;
const MAX_PATH_BYTES: usize = 4096;

/// 只接受绝对、无穿越段的 `.json` 文件路径；目录由原生保存选择器决定，不在此自动创建。
fn validate_backup_path(path: &str) -> Result<PathBuf, String> {
    if path.is_empty() || path.len() > MAX_PATH_BYTES || path.chars().any(char::is_control) {
        return Err("BACKUP_INVALID_PATH".into());
    }
    let path = PathBuf::from(path);
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir | Component::CurDir))
        || path.file_name().is_none()
        || !path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
    {
        return Err("BACKUP_INVALID_PATH".into());
    }
    Ok(path)
}

/// 读取前拒绝符号链接与非普通文件；打开后仍按上限读取，防止元数据检查后的文件增长绕过限制。
fn read_backup_file_with_limit(path: &str, limit: usize) -> Result<String, String> {
    let path = validate_backup_path(path)?;
    let metadata = std::fs::symlink_metadata(&path).map_err(|_| "BACKUP_READ_FAILED".to_owned())?;
    if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
        return Err("BACKUP_INVALID_PATH".into());
    }
    if metadata.len() > limit as u64 {
        return Err("BACKUP_TOO_LARGE".into());
    }

    let file = File::open(&path).map_err(|_| "BACKUP_READ_FAILED".to_owned())?;
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "BACKUP_READ_FAILED".to_owned())?;
    if bytes.len() > limit {
        return Err("BACKUP_TOO_LARGE".into());
    }
    String::from_utf8(bytes).map_err(|_| "BACKUP_INVALID_UTF8".to_owned())
}

/// 临时文件落盘后原子替换目标；persist 在 Unix 与 Windows 都支持覆盖既有文件。
/// NOTE: 临时文件必须与目标同目录，否则跨文件系统无法保证原子性；失败时 NamedTempFile 自动清理。
fn write_backup_file_with_limit(path: &str, contents: &str, limit: usize) -> Result<(), String> {
    if contents.len() > limit {
        return Err("BACKUP_TOO_LARGE".into());
    }
    let path = validate_backup_path(path)?;
    match std::fs::symlink_metadata(&path) {
        Ok(metadata) if !metadata.file_type().is_file() || metadata.file_type().is_symlink() => {
            return Err("BACKUP_INVALID_PATH".into());
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("BACKUP_WRITE_FAILED".into()),
    }
    let parent = path.parent().ok_or("BACKUP_INVALID_PATH")?;
    if !parent.is_dir() {
        return Err("BACKUP_WRITE_FAILED".into());
    }

    let mut temp_file = Builder::new()
        .prefix(".tuanzi-backup-")
        .suffix(".tmp")
        .tempfile_in(parent)
        .map_err(|_| "BACKUP_WRITE_FAILED".to_owned())?;
    temp_file
        .write_all(contents.as_bytes())
        .and_then(|()| temp_file.as_file().sync_all())
        .map_err(|_| "BACKUP_WRITE_FAILED".to_owned())?;
    temp_file
        .persist(&path)
        .map(|_| ())
        .map_err(|_| "BACKUP_WRITE_FAILED".to_owned())
}

/// 读取原生打开选择器返回的存档文件，不在 Rust 侧重复解析 core 的存档结构。
///
/// @param path 原生选择器返回的绝对 `.json` 文件路径
/// @returns 存档 UTF-8 全文
/// @throws 路径非法、文件过大、读取失败或非 UTF-8 时返回稳定 `BACKUP_*` 错误码
#[tauri::command]
pub async fn read_backup_file(path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || read_backup_file_with_limit(&path, MAX_BACKUP_BYTES))
        .await
        .map_err(|_| "BACKUP_READ_FAILED".to_owned())?
}

/// 将完整存档原子写入原生保存选择器返回的位置；JSON 校验由 core 在调用前完成。
///
/// @param path 原生选择器返回的绝对 `.json` 文件路径
/// @param contents 已序列化并校验的存档全文，最大 16 MiB
/// @returns 原子替换完成后无返回值
/// @throws 路径非法、内容过大或任一落盘步骤失败时返回稳定 `BACKUP_*` 错误码
#[tauri::command]
pub async fn write_backup_file(path: String, contents: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        write_backup_file_with_limit(&path, &contents, MAX_BACKUP_BYTES)
    })
    .await
    .map_err(|_| "BACKUP_WRITE_FAILED".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::{read_backup_file_with_limit, validate_backup_path, write_backup_file_with_limit};
    use std::fs;
    use std::path::PathBuf;

    /// 每个用例使用独立目录，避免原子写用例并行时互相观察临时文件。
    fn temp_dir(tag: &str) -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("tuanzi-backup-native-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).unwrap();
        directory
    }

    #[test]
    fn 路径只放行绝对json文件且拒绝穿越() {
        for name in ["tuanzi.json", "tuanzi.JSON"] {
            let path = std::env::temp_dir().join(name);
            assert!(validate_backup_path(path.to_str().unwrap()).is_ok());
        }
        for invalid in [
            "tuanzi.json",
            "/tmp/tuanzi.txt",
            "/tmp/../tuanzi.json",
            "/tmp",
        ] {
            assert_eq!(
                validate_backup_path(invalid).unwrap_err(),
                "BACKUP_INVALID_PATH"
            );
        }
    }

    #[test]
    fn 原子写可替换既有存档并保留中文且不残留临时文件() {
        let directory = temp_dir("round-trip");
        let path = directory.join("tuanzi.json");
        fs::write(&path, "old").unwrap();

        write_backup_file_with_limit(path.to_str().unwrap(), "{\"name\":\"团子\"}", 1024).unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"name\":\"团子\"}");
        assert_eq!(fs::read_dir(&directory).unwrap().count(), 1);
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn 超限写提前拒绝且不破坏旧文件() {
        let directory = temp_dir("write-limit");
        let path = directory.join("tuanzi.json");
        fs::write(&path, "old").unwrap();

        let error = write_backup_file_with_limit(path.to_str().unwrap(), "12345", 4).unwrap_err();

        assert_eq!(error, "BACKUP_TOO_LARGE");
        assert_eq!(fs::read_to_string(&path).unwrap(), "old");
        assert_eq!(fs::read_dir(&directory).unwrap().count(), 1);
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn 读取限制在元数据与流两层生效() {
        let directory = temp_dir("read-limit");
        let path = directory.join("tuanzi.json");
        fs::write(&path, "12345").unwrap();

        assert_eq!(
            read_backup_file_with_limit(path.to_str().unwrap(), 4).unwrap_err(),
            "BACKUP_TOO_LARGE"
        );
        assert_eq!(
            read_backup_file_with_limit(path.to_str().unwrap(), 5).unwrap(),
            "12345"
        );
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn 读取拒绝非utf8内容与符号链接() {
        let directory = temp_dir("read-invalid");
        let invalid_utf8 = directory.join("invalid.json");
        fs::write(&invalid_utf8, [0xff, 0xfe]).unwrap();
        assert_eq!(
            read_backup_file_with_limit(invalid_utf8.to_str().unwrap(), 16).unwrap_err(),
            "BACKUP_INVALID_UTF8"
        );

        #[cfg(unix)]
        {
            let target = directory.join("target.json");
            let link = directory.join("link.json");
            fs::write(&target, "{}").unwrap();
            std::os::unix::fs::symlink(&target, &link).unwrap();
            assert_eq!(
                read_backup_file_with_limit(link.to_str().unwrap(), 16).unwrap_err(),
                "BACKUP_INVALID_PATH"
            );
        }
        let _ = fs::remove_dir_all(directory);
    }
}
