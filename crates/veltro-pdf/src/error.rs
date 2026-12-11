//! Error types for `veltro-pdf`.

use std::path::PathBuf;
use thiserror::Error;

/// Unified result alias for `veltro-pdf`.
pub type Result<T> = std::result::Result<T, PdfError>;

/// Errors returned by the Veltro PDF export engine.
#[derive(Debug, Error)]
pub enum PdfError {
    #[error("I/O error at {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    #[error("Core persistence error: {0}")]
    Core(#[from] veltro_core::CoreError),

    #[error("No suitable Unicode TrueType system font found (tried: {0})")]
    FontNotFound(String),

    #[error("Failed to parse TrueType font '{path}': {reason}")]
    FontParse { path: PathBuf, reason: String },

    #[error("Invalid PDF export input: {0}")]
    InvalidInput(String),
}
