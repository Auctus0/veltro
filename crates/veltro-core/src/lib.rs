//! Core domain types, recent-files/settings persistence, and shared utilities for Veltro Office.

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
