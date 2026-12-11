//! Pure-Rust Unicode PDF export engine for Veltro Write, Grid, and Deck.

pub mod canvas;
pub mod document;
pub mod error;
pub mod fonts;
pub mod presentation;
pub mod workbook;

pub use document::{export_document_pdf, render_document_pdf_bytes};
pub use error::{PdfError, Result};
pub use fonts::{FontBank, FontStyle};
pub use presentation::{export_presentation_pdf, render_presentation_pdf_bytes};
pub use workbook::{col_index_to_letters, export_workbook_pdf, render_workbook_pdf_bytes};

/// Returns the crate version string.
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests;
