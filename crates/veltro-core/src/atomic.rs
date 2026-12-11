//! Atomic file writer safe for Windows and POSIX filesystems.

use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;
use uuid::Uuid;

use crate::error::{CoreError, Result};

/// Writes files atomically via a flushed, synced sibling temporary file and atomic rename.
pub struct AtomicWriter;

impl AtomicWriter {
    /// Atomically writes raw `bytes` to `target_path`.
    ///
    /// Creates parent directories if missing, writes to a unique temporary file in the same
    /// directory, flushes and fsyncs to disk, closes the handle, and replaces `target_path`.
    pub fn write_bytes(target_path: impl AsRef<Path>, bytes: &[u8]) -> Result<()> {
        let target = target_path.as_ref();
        let parent = match target.parent() {
            Some(p) if !p.as_os_str().is_empty() => p,
            _ => Path::new("."),
        };

        if parent != Path::new(".") {
            fs::create_dir_all(parent).map_err(|e| CoreError::io(parent, e))?;
        }

        let file_name = target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("veltro");
        let tmp_name = format!(".{file_name}.{}.tmp", Uuid::new_v4());
        let tmp_path = parent.join(tmp_name);

        let write_result = (|| -> Result<()> {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&tmp_path)
                .map_err(|e| CoreError::io(&tmp_path, e))?;

            file.write_all(bytes)
                .map_err(|e| CoreError::io(&tmp_path, e))?;
            file.flush().map_err(|e| CoreError::io(&tmp_path, e))?;
            file.sync_all().map_err(|e| CoreError::io(&tmp_path, e))?;
            // File handle is dropped here before rename (required on Windows).
            Ok(())
        })();

        if let Err(err) = write_result {
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }

        if let Err(err) = rename_replace(&tmp_path, target) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }

        Ok(())
    }

    /// Atomically writes UTF-8 text to `target_path`.
    pub fn write_str(target_path: impl AsRef<Path>, text: &str) -> Result<()> {
        Self::write_bytes(target_path, text.as_bytes())
    }

    /// Atomically serializes `value` as pretty-printed JSON to `target_path`.
    pub fn write_json<T: Serialize + ?Sized>(target_path: impl AsRef<Path>, value: &T) -> Result<()> {
        let bytes = serde_json::to_vec_pretty(value)?;
        Self::write_bytes(target_path, &bytes)
    }
}

fn rename_replace(tmp_path: &Path, target: &Path) -> Result<()> {
    let mut last_err: Option<std::io::Error> = None;

    // On Windows, transient antivirus/indexer locks can cause ERROR_SHARING_VIOLATION (32)
    // or ERROR_ACCESS_DENIED (5) right after closing a newly written file.
    let attempts = if cfg!(windows) { 5 } else { 1 };
    for attempt in 0..attempts {
        match fs::rename(tmp_path, target) {
            Ok(()) => return Ok(()),
            Err(err) => {
                let transient = cfg!(windows)
                    && matches!(err.raw_os_error(), Some(5) | Some(32));
                last_err = Some(err);
                if transient && attempt + 1 < attempts {
                    thread::sleep(Duration::from_millis(10 * (attempt as u64 + 1)));
                    continue;
                }
                break;
            }
        }
    }

    Err(CoreError::io(
        PathBuf::from(target),
        last_err.expect("at least one rename attempt ran"),
    ))
}
