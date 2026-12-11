//! OOXML (`.docx`, `.xlsx`, `.pptx`) reader, writer, and shared IR crate for Veltro Office.

pub mod docx;
pub mod error;
pub mod model;
pub mod pptx;
pub mod xlsx;
mod xml_util;

pub use docx::{read_docx, read_docx_bytes, write_docx, write_docx_bytes};
pub use error::{OoxmlError, Result};
pub use model::*;
pub use pptx::{read_pptx, read_pptx_bytes, write_pptx, write_pptx_bytes};
pub use xlsx::{read_xlsx, read_xlsx_bytes, write_xlsx, write_xlsx_bytes};

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
