//! Application identifier enum shared across all Veltro Office desktop apps.

use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

use crate::error::CoreError;

/// Identifies one of the three Veltro Office applications.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AppId {
    Write,
    Grid,
    Deck,
}

impl AppId {
    /// Returns the lowercase canonical identifier (`"write"`, `"grid"`, `"deck"`).
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Write => "write",
            Self::Grid => "grid",
            Self::Deck => "deck",
        }
    }

    /// Returns the human-readable Turkish/brand application title.
    pub const fn display_name(self) -> &'static str {
        match self {
            Self::Write => "Veltro Write",
            Self::Grid => "Veltro Grid",
            Self::Deck => "Veltro Deck",
        }
    }
}

impl fmt::Display for AppId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for AppId {
    type Err = CoreError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "write" => Ok(Self::Write),
            "grid" => Ok(Self::Grid),
            "deck" => Ok(Self::Deck),
            other => Err(CoreError::InvalidInput(format!(
                "unknown AppId '{other}', expected write | grid | deck"
            ))),
        }
    }
}
