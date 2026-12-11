//! RFC-4180 CSV reader and writer with UTF-8 BOM safety and `,` / `;` auto-detection.

use crate::engine::SpreadsheetEngine;
use crate::types::{CellAddr, EngineError};

/// Options controlling CSV import and export behavior.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CsvOptions {
    /// Explicit delimiter on read (`None` auto-detects `,` vs `;`).
    pub delimiter: Option<char>,
    /// Delimiter used when writing CSV (default `,`).
    pub write_delimiter: char,
    /// Prepend UTF-8 BOM (`\u{FEFF}`) when writing CSV.
    pub write_bom: bool,
    /// When true, exports evaluated display text; when false, exports raw inputs/formulas.
    pub export_evaluated: bool,
}

impl Default for CsvOptions {
    fn default() -> Self {
        Self {
            delimiter: None,
            write_delimiter: ',',
            write_bom: false,
            export_evaluated: true,
        }
    }
}

/// Strips a leading UTF-8 BOM (`\u{FEFF}`) if present.
pub fn strip_utf8_bom(input: &str) -> &str {
    input.strip_prefix('\u{FEFF}').unwrap_or(input)
}

/// Auto-detects whether a CSV payload uses `,` or `;` as its field delimiter.
/// Handles quoted fields and Turkish-locale CSVs where `,` may appear inside decimal values.
pub fn detect_csv_delimiter(input: &str) -> char {
    let src = strip_utf8_bom(input);
    let mut line_counts: Vec<(usize, usize)> = Vec::new();
    let mut in_quotes = false;
    let mut commas = 0usize;
    let mut semis = 0usize;
    let mut chars = src.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                } else {
                    in_quotes = false;
                }
            }
        } else {
            match ch {
                '"' => in_quotes = true,
                ',' => commas += 1,
                ';' => semis += 1,
                '\n' => {
                    if commas > 0 || semis > 0 {
                        line_counts.push((commas, semis));
                    }
                    commas = 0;
                    semis = 0;
                    if line_counts.len() >= 20 {
                        break;
                    }
                }
                '\r' => {}
                _ => {}
            }
        }
    }
    if (commas > 0 || semis > 0) && line_counts.len() < 20 {
        line_counts.push((commas, semis));
    }

    if line_counts.is_empty() {
        return ',';
    }

    let total_commas: usize = line_counts.iter().map(|(c, _)| *c).sum();
    let total_semis: usize = line_counts.iter().map(|(_, s)| *s).sum();

    if total_semis == 0 {
        return ',';
    }
    if total_commas == 0 {
        return ';';
    }

    // Check column-count consistency across sampled lines (consistent non-zero count wins).
    let semi_first = line_counts[0].1;
    let comma_first = line_counts[0].0;
    let semi_consistent = semi_first > 0 && line_counts.iter().all(|(_, s)| *s == semi_first);
    let comma_consistent = comma_first > 0 && line_counts.iter().all(|(c, _)| *c == comma_first);

    if semi_consistent && !comma_consistent {
        ';'
    } else if comma_consistent && !semi_consistent {
        ','
    } else if total_semis > total_comma_weight(total_commas) {
        ';'
    } else {
        ','
    }
}

fn total_comma_weight(total_commas: usize) -> usize {
    total_commas
}

/// Parses an RFC-4180 CSV string into `(detected_delimiter, rows)`.
pub fn parse_csv(
    input: &str,
    delimiter: Option<char>,
) -> Result<(char, Vec<Vec<String>>), EngineError> {
    let src = strip_utf8_bom(input);
    let delim = delimiter.unwrap_or_else(|| detect_csv_delimiter(src));
    if src.is_empty() {
        return Ok((delim, Vec::new()));
    }

    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut field_started_quoted = false;
    let mut at_field_start = true;
    let mut chars = src.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
        } else if ch == '"' && at_field_start {
            in_quotes = true;
            field_started_quoted = true;
            at_field_start = false;
        } else if ch == delim {
            current_row.push(std::mem::take(&mut field));
            at_field_start = true;
            field_started_quoted = false;
        } else if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            current_row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut current_row));
            at_field_start = true;
            field_started_quoted = false;
        } else if ch == '\n' {
            current_row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut current_row));
            at_field_start = true;
            field_started_quoted = false;
        } else {
            if field_started_quoted && !ch.is_whitespace() {
                return Err(EngineError::CsvError(
                    "Unexpected character after closing quote".to_string(),
                ));
            }
            if !field_started_quoted {
                field.push(ch);
            }
            at_field_start = false;
        }
    }

    if in_quotes {
        return Err(EngineError::CsvError(
            "Unterminated quoted CSV field".to_string(),
        ));
    }

    // Push final row unless input ended right after a newline
    if !at_field_start || !current_row.is_empty() {
        current_row.push(field);
        rows.push(current_row);
    }

    Ok((delim, rows))
}

/// Serializes rows into an RFC-4180 compliant CSV string.
pub fn write_csv(rows: &[Vec<String>], delimiter: char, write_bom: bool) -> String {
    let mut out = String::new();
    if write_bom {
        out.push('\u{FEFF}');
    }
    for (r_idx, row) in rows.iter().enumerate() {
        if r_idx > 0 {
            out.push_str("\r\n");
        }
        for (c_idx, val) in row.iter().enumerate() {
            if c_idx > 0 {
                out.push(delimiter);
            }
            let needs_quote = val.contains(delimiter)
                || val.contains('"')
                || val.contains('\n')
                || val.contains('\r');
            if needs_quote {
                out.push('"');
                for ch in val.chars() {
                    if ch == '"' {
                        out.push_str("\"\"");
                    } else {
                        out.push(ch);
                    }
                }
                out.push('"');
            } else {
                out.push_str(val);
            }
        }
    }
    out
}

impl SpreadsheetEngine {
    /// Imports a CSV string into a named sheet (creating it if needed, or overwriting if it exists).
    /// Returns the sheet index.
    pub fn import_csv(
        &mut self,
        sheet_name: &str,
        content: &str,
        options: &CsvOptions,
    ) -> Result<usize, EngineError> {
        let (_, rows) = parse_csv(content, options.delimiter)?;
        let sheet_idx = match self.sheet_index(sheet_name) {
            Some(idx) => idx,
            None => self.add_sheet(sheet_name)?,
        };
        self.sheet_mut(sheet_idx)?.cells.clear();
        self.rebuild_all_dependencies();
        for (r_idx, row) in rows.into_iter().enumerate() {
            for (c_idx, raw) in row.into_iter().enumerate() {
                if !raw.is_empty() {
                    self.set_cell_raw(
                        CellAddr::new(sheet_idx, r_idx as u32, c_idx as u32),
                        raw,
                    )?;
                }
            }
        }
        Ok(sheet_idx)
    }

    /// Exports a worksheet to an RFC-4180 CSV string.
    pub fn export_csv(&self, sheet_idx: usize, options: &CsvOptions) -> Result<String, EngineError> {
        let sheet = self.sheet(sheet_idx)?;
        let Some((max_row, max_col)) = sheet.used_bounds() else {
            return Ok(if options.write_bom {
                "\u{FEFF}".to_string()
            } else {
                String::new()
            });
        };

        let mut rows = Vec::with_capacity((max_row + 1) as usize);
        for r in 0..=max_row {
            let mut row = Vec::with_capacity((max_col + 1) as usize);
            for c in 0..=max_col {
                let addr = CellAddr::new(sheet_idx, r, c);
                let text = if options.export_evaluated {
                    self.get_display(addr)
                } else {
                    self.get_raw(addr).to_string()
                };
                row.push(text);
            }
            rows.push(row);
        }

        Ok(write_csv(&rows, options.write_delimiter, options.write_bom))
    }
}
