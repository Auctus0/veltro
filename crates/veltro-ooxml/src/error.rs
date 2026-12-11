//! Error types for the `veltro-ooxml` crate.

use thiserror::Error;

/// Crate-wide result type for OOXML operations.
pub type Result<T> = std::result::Result<T, OoxmlError>;

/// Errors produced when reading or writing `.docx`, `.xlsx`, or `.pptx` packages.
#[derive(Debug, Error)]
pub enum OoxmlError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("ZIP archive error: {0}")]
    Zip(#[from] zip::result::ZipError),

    #[error("XML parsing error: {0}")]
    Xml(#[from] quick_xml::Error),

    #[error("XML attribute error: {0}")]
    XmlAttr(#[from] quick_xml::events::attributes::AttrError),

    #[error("UTF-8 decode error: {0}")]
    Utf8(#[from] std::string::FromUtf8Error),

    #[error("Base64 decode error: {0}")]
    Base64(#[from] base64::DecodeError),

    #[error("Invalid OOXML package: {0}")]
    InvalidFormat(String),
}
