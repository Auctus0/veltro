pub mod session;
pub mod types;

use std::path::Path;
use std::process::Command;
use std::sync::Mutex;

use tauri::State;
use veltro_core::{
    AppId, AppSettings, RecentFileEntry, RecoverySnapshot, VeltroPaths,
    open_windows_default_apps_settings, register_current_exe_associations,
};
use veltro_ooxml::ChartSpec;

use crate::session::{
    check_recovery_with_paths, clear_recovery_with_paths, export_csv_to_path, export_pdf_to_path,
    extract_initial_grid_arg, get_recent_files_with_paths, get_settings_with_paths,
    import_csv_with_paths, open_xlsx_with_paths, remove_recent_file_with_paths,
    restore_recovery_with_paths, save_recovery_with_paths, save_settings_with_paths,
    save_xlsx_with_paths, GridSession,
};
use crate::types::{
    CellEdit, CellMutationResult, ChartDataPayload, GridBackendError, GridCellDto, SelectionStats,
    StylePatch, WorkbookMeta,
};

type CmdResult<T> = std::result::Result<T, String>;

pub struct GridState(pub Mutex<GridSession>);

impl Default for GridState {
    fn default() -> Self {
        Self(Mutex::new(GridSession::new()))
    }
}

fn resolve_paths() -> std::result::Result<VeltroPaths, GridBackendError> {
    let paths = VeltroPaths::resolve()?;
    paths.ensure_dirs()?;
    Ok(paths)
}

fn lock_session<'a>(
    state: &'a State<'a, GridState>,
) -> std::result::Result<std::sync::MutexGuard<'a, GridSession>, String> {
    state
        .0
        .lock()
        .map_err(|_| "Oturum kilidi alınamadı".to_string())
}

#[tauri::command]
fn get_initial_file() -> Option<String> {
    extract_initial_grid_arg(std::env::args())
}

#[tauri::command]
fn new_workbook(state: State<'_, GridState>) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    Ok(session.reset_to_new())
}

#[tauri::command]
fn open_xlsx(state: State<'_, GridState>, path: String) -> CmdResult<WorkbookMeta> {
    let paths = resolve_paths().map_err(String::from)?;
    let mut session = lock_session(&state)?;
    open_xlsx_with_paths(&mut session, &paths, Path::new(&path)).map_err(String::from)
}

#[tauri::command]
fn save_xlsx(state: State<'_, GridState>, path: String) -> CmdResult<WorkbookMeta> {
    let paths = resolve_paths().map_err(String::from)?;
    let mut session = lock_session(&state)?;
    save_xlsx_with_paths(&mut session, &paths, Path::new(&path)).map_err(String::from)
}

#[tauri::command]
fn import_csv(state: State<'_, GridState>, path: String) -> CmdResult<WorkbookMeta> {
    let paths = resolve_paths().map_err(String::from)?;
    let mut session = lock_session(&state)?;
    import_csv_with_paths(&mut session, &paths, Path::new(&path)).map_err(String::from)
}

#[tauri::command]
fn export_csv(state: State<'_, GridState>, path: String) -> CmdResult<()> {
    let session = lock_session(&state)?;
    export_csv_to_path(&session, Path::new(&path), None).map_err(String::from)
}

#[tauri::command]
fn export_pdf(state: State<'_, GridState>, path: String) -> CmdResult<()> {
    let session = lock_session(&state)?;
    export_pdf_to_path(&session, Path::new(&path)).map_err(String::from)
}

#[tauri::command]
fn get_workbook_meta(state: State<'_, GridState>) -> CmdResult<WorkbookMeta> {
    let session = lock_session(&state)?;
    Ok(session.meta())
}

#[tauri::command]
fn set_active_sheet(state: State<'_, GridState>, idx: usize) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.set_active_sheet(idx).map_err(String::from)
}

#[tauri::command]
fn get_viewport(
    state: State<'_, GridState>,
    sheet: usize,
    r0: u32,
    r1: u32,
    c0: u32,
    c1: u32,
) -> CmdResult<Vec<GridCellDto>> {
    let session = lock_session(&state)?;
    session.get_viewport(sheet, r0, r1, c0, c1).map_err(String::from)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn set_cell(
    state: State<'_, GridState>,
    sheet: usize,
    row: u32,
    col: u32,
    raw: String,
    r0: Option<u32>,
    r1: Option<u32>,
    c0: Option<u32>,
    c1: Option<u32>,
) -> CmdResult<CellMutationResult> {
    let mut session = lock_session(&state)?;
    let vp = match (r0, r1, c0, c1) {
        (Some(a), Some(b), Some(c), Some(d)) => Some((a, b, c, d)),
        _ => None,
    };
    session
        .set_cell(sheet, row, col, raw, vp)
        .map_err(String::from)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn set_cells_batch(
    state: State<'_, GridState>,
    sheet: usize,
    edits: Vec<CellEdit>,
    r0: Option<u32>,
    r1: Option<u32>,
    c0: Option<u32>,
    c1: Option<u32>,
) -> CmdResult<CellMutationResult> {
    let mut session = lock_session(&state)?;
    let vp = match (r0, r1, c0, c1) {
        (Some(a), Some(b), Some(c), Some(d)) => Some((a, b, c, d)),
        _ => None,
    };
    session
        .set_cells_batch(sheet, edits, vp)
        .map_err(String::from)
}

#[tauri::command]
fn set_range_style(
    state: State<'_, GridState>,
    sheet: usize,
    start_row: u32,
    start_col: u32,
    end_row: u32,
    end_col: u32,
    style_patch: StylePatch,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session
        .set_range_style(sheet, start_row, start_col, end_row, end_col, style_patch)
        .map_err(String::from)
}

#[tauri::command]
fn merge_cells(
    state: State<'_, GridState>,
    sheet: usize,
    start_row: u32,
    start_col: u32,
    end_row: u32,
    end_col: u32,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session
        .merge_cells(sheet, start_row, start_col, end_row, end_col)
        .map_err(String::from)
}

#[tauri::command]
fn unmerge_cells(
    state: State<'_, GridState>,
    sheet: usize,
    start_row: u32,
    start_col: u32,
    end_row: u32,
    end_col: u32,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session
        .unmerge_cells(sheet, start_row, start_col, end_row, end_col)
        .map_err(String::from)
}

#[tauri::command]
fn set_freeze_panes(
    state: State<'_, GridState>,
    sheet: usize,
    rows: u32,
    cols: u32,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session
        .set_freeze_panes(sheet, rows, cols)
        .map_err(String::from)
}

#[tauri::command]
fn set_col_width(
    state: State<'_, GridState>,
    sheet: usize,
    col: u32,
    width: f64,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.set_col_width(sheet, col, width).map_err(String::from)
}

#[tauri::command]
fn set_row_height(
    state: State<'_, GridState>,
    sheet: usize,
    row: u32,
    height: f64,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session
        .set_row_height(sheet, row, height)
        .map_err(String::from)
}

#[tauri::command]
fn add_sheet(state: State<'_, GridState>, name: String) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.add_sheet(name).map_err(String::from)
}

#[tauri::command]
fn rename_sheet(
    state: State<'_, GridState>,
    idx: usize,
    name: String,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.rename_sheet(idx, name).map_err(String::from)
}

#[tauri::command]
fn delete_sheet(state: State<'_, GridState>, idx: usize) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.delete_sheet(idx).map_err(String::from)
}

#[tauri::command]
fn insert_rows(
    state: State<'_, GridState>,
    sheet: usize,
    row: u32,
    count: u32,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.insert_rows(sheet, row, count).map_err(String::from)
}

#[tauri::command]
fn delete_rows(
    state: State<'_, GridState>,
    sheet: usize,
    row: u32,
    count: u32,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.delete_rows(sheet, row, count).map_err(String::from)
}

#[tauri::command]
fn insert_cols(
    state: State<'_, GridState>,
    sheet: usize,
    col: u32,
    count: u32,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.insert_cols(sheet, col, count).map_err(String::from)
}

#[tauri::command]
fn delete_cols(
    state: State<'_, GridState>,
    sheet: usize,
    col: u32,
    count: u32,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.delete_cols(sheet, col, count).map_err(String::from)
}

#[tauri::command]
fn find_edge_cell(
    state: State<'_, GridState>,
    sheet: usize,
    row: u32,
    col: u32,
    dr: i32,
    dc: i32,
) -> CmdResult<(u32, u32)> {
    let session = lock_session(&state)?;
    session
        .find_edge_cell(sheet, row, col, dr, dc)
        .map_err(String::from)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn sort_range(
    state: State<'_, GridState>,
    sheet: usize,
    start_row: u32,
    start_col: u32,
    end_row: u32,
    end_col: u32,
    sort_col: u32,
    ascending: bool,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session
        .sort_range(sheet, start_row, start_col, end_row, end_col, sort_col, ascending)
        .map_err(String::from)
}

#[tauri::command]
fn get_column_unique_values(
    state: State<'_, GridState>,
    sheet: usize,
    col: u32,
) -> CmdResult<Vec<String>> {
    let session = lock_session(&state)?;
    session
        .get_column_unique_values(sheet, col)
        .map_err(String::from)
}

#[tauri::command]
fn apply_filter(
    state: State<'_, GridState>,
    sheet: usize,
    col: u32,
    allowed_values: Vec<String>,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session
        .apply_filter(sheet, col, allowed_values)
        .map_err(String::from)
}

#[tauri::command]
fn clear_filter(state: State<'_, GridState>, sheet: usize) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.clear_filter(sheet).map_err(String::from)
}

#[tauri::command]
fn add_chart(
    state: State<'_, GridState>,
    sheet: usize,
    chart_spec: ChartSpec,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.add_chart(sheet, chart_spec).map_err(String::from)
}

#[tauri::command]
fn update_chart(
    state: State<'_, GridState>,
    sheet: usize,
    chart_spec: ChartSpec,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.update_chart(sheet, chart_spec).map_err(String::from)
}

#[tauri::command]
fn delete_chart(
    state: State<'_, GridState>,
    sheet: usize,
    chart_id: String,
) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.delete_chart(sheet, chart_id).map_err(String::from)
}

#[tauri::command]
fn get_chart_data(
    state: State<'_, GridState>,
    sheet: usize,
    range_str: String,
) -> CmdResult<ChartDataPayload> {
    let session = lock_session(&state)?;
    session
        .get_chart_data(sheet, &range_str)
        .map_err(String::from)
}

#[tauri::command]
fn get_selection_stats(
    state: State<'_, GridState>,
    sheet: usize,
    start_row: u32,
    start_col: u32,
    end_row: u32,
    end_col: u32,
) -> CmdResult<SelectionStats> {
    let session = lock_session(&state)?;
    session
        .get_selection_stats(sheet, start_row, start_col, end_row, end_col)
        .map_err(String::from)
}

#[tauri::command]
fn undo(state: State<'_, GridState>) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.undo().map_err(String::from)
}

#[tauri::command]
fn redo(state: State<'_, GridState>) -> CmdResult<WorkbookMeta> {
    let mut session = lock_session(&state)?;
    session.redo().map_err(String::from)
}

#[tauri::command]
fn get_recent_files() -> CmdResult<Vec<RecentFileEntry>> {
    let paths = resolve_paths().map_err(String::from)?;
    get_recent_files_with_paths(&paths).map_err(String::from)
}

#[tauri::command]
fn remove_recent_file(path: String) -> CmdResult<Vec<RecentFileEntry>> {
    let paths = resolve_paths().map_err(String::from)?;
    remove_recent_file_with_paths(&paths, Path::new(&path)).map_err(String::from)
}

#[tauri::command]
fn get_settings() -> CmdResult<AppSettings> {
    let paths = resolve_paths().map_err(String::from)?;
    get_settings_with_paths(&paths).map_err(String::from)
}

#[tauri::command]
fn save_settings(settings: AppSettings) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    save_settings_with_paths(&paths, &settings).map_err(String::from)
}

#[tauri::command]
fn save_recovery(
    state: State<'_, GridState>,
    doc_id: String,
    title: String,
) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    let session = lock_session(&state)?;
    save_recovery_with_paths(&session, &paths, &doc_id, &title).map_err(String::from)
}

#[tauri::command]
fn check_recovery() -> CmdResult<Vec<RecoverySnapshot>> {
    let paths = resolve_paths().map_err(String::from)?;
    check_recovery_with_paths(&paths).map_err(String::from)
}

#[tauri::command]
fn clear_recovery(doc_id: String) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    clear_recovery_with_paths(&paths, &doc_id).map_err(String::from)
}

#[tauri::command]
fn restore_recovery(state: State<'_, GridState>, doc_id: String) -> CmdResult<WorkbookMeta> {
    let paths = resolve_paths().map_err(String::from)?;
    let mut session = lock_session(&state)?;
    restore_recovery_with_paths(&mut session, &paths, &doc_id).map_err(String::from)
}

#[tauri::command]
fn open_new_window(file_path: Option<String>) -> CmdResult<()> {
    let exe = std::env::current_exe().map_err(|e| GridBackendError::Io(e).to_string())?;
    let mut cmd = Command::new(exe);
    if let Some(path) = file_path.filter(|p| !p.trim().is_empty()) {
        cmd.arg(path);
    }
    cmd.spawn()
        .map_err(|e| GridBackendError::Io(e).to_string())?;
    Ok(())
}

#[tauri::command]
fn register_file_associations() -> CmdResult<String> {
    register_current_exe_associations(AppId::Grid)
        .map_err(|e| GridBackendError::Core(e).to_string())
}

#[tauri::command]
fn open_default_apps_settings() -> CmdResult<()> {
    open_windows_default_apps_settings().map_err(|e| GridBackendError::Core(e).to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(GridState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_initial_file,
            new_workbook,
            open_xlsx,
            save_xlsx,
            import_csv,
            export_csv,
            export_pdf,
            get_workbook_meta,
            set_active_sheet,
            get_viewport,
            set_cell,
            set_cells_batch,
            set_range_style,
            merge_cells,
            unmerge_cells,
            set_freeze_panes,
            set_col_width,
            set_row_height,
            add_sheet,
            rename_sheet,
            delete_sheet,
            insert_rows,
            delete_rows,
            insert_cols,
            delete_cols,
            find_edge_cell,
            sort_range,
            get_column_unique_values,
            apply_filter,
            clear_filter,
            add_chart,
            update_chart,
            delete_chart,
            get_chart_data,
            get_selection_stats,
            undo,
            redo,
            get_recent_files,
            remove_recent_file,
            get_settings,
            save_settings,
            save_recovery,
            check_recovery,
            clear_recovery,
            restore_recovery,
            open_new_window,
            register_file_associations,
            open_default_apps_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Veltro Grid");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use veltro_core::Theme;
    use veltro_formula::{CurrencySymbol, HorizontalAlign, NumberFormat, ValueType};
    use veltro_ooxml::{CellBorders, ChartType};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    fn make_temp_dir(name: &str) -> PathBuf {
        let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let dir = std::env::temp_dir().join(format!("veltro-grid-{name}-{pid}-{seq}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn extracts_initial_xlsx_and_csv_args() {
        assert_eq!(
            extract_initial_grid_arg(["veltro-grid.exe", "--flag", "C:\\tablo\\butce.XLSX"]),
            Some("C:\\tablo\\butce.XLSX".to_string())
        );
        assert_eq!(
            extract_initial_grid_arg(["veltro-grid.exe", "veriler.csv"]),
            Some("veriler.csv".to_string())
        );
        assert_eq!(
            extract_initial_grid_arg(["veltro-grid.exe", "notlar.txt"]),
            None
        );
    }

    #[test]
    fn formula_recalc_and_undo_redo() {
        let mut session = GridSession::new();
        session.set_cell(0, 0, 0, "10".into(), None).unwrap();
        session.set_cell(0, 1, 0, "20".into(), None).unwrap();
        let res = session
            .set_cell(0, 2, 0, "=SUM(A1:A2)".into(), Some((0, 3, 0, 0)))
            .unwrap();
        assert_eq!(res.cells[2].display, "30");
        assert_eq!(res.cells[2].value_type, ValueType::Number);
        assert!(!res.cells[2].is_error);

        // Update A1 -> A3 automatically recalculates to 60
        let res2 = session
            .set_cell(0, 0, 0, "40".into(), Some((0, 3, 0, 0)))
            .unwrap();
        assert_eq!(res2.cells[2].display, "60");
        assert!(res2.meta.can_undo);

        // Undo reverts A1 back to 10 and A3 back to 30
        let meta_undo = session.undo().unwrap();
        assert!(meta_undo.can_redo);
        let vp = session.get_viewport(0, 0, 2, 0, 0).unwrap();
        assert_eq!(vp[0].display, "10");
        assert_eq!(vp[2].display, "30");

        // Redo restores A1 = 40 and A3 = 60
        session.redo().unwrap();
        let vp2 = session.get_viewport(0, 0, 2, 0, 0).unwrap();
        assert_eq!(vp2[0].display, "40");
        assert_eq!(vp2[2].display, "60");
    }

    #[test]
    fn styling_merge_freeze_and_sheets() {
        let mut session = GridSession::new();
        session.set_cell(0, 0, 0, "1250.5".into(), None).unwrap();
        session
            .set_range_style(
                0,
                0,
                0,
                1,
                1,
                StylePatch {
                    bold: Some(true),
                    text_color: Some(Some("#059669".to_string())),
                    fill_color: Some(Some("#ECFDF5".to_string())),
                    h_align: Some(HorizontalAlign::Right),
                    number_format: Some(NumberFormat::Currency {
                        symbol: CurrencySymbol::Try,
                        decimals: 2,
                    }),
                    borders: Some(CellBorders {
                        top: true,
                        bottom: true,
                        left: true,
                        right: true,
                        color: Some("#059669".to_string()),
                    }),
                    ..Default::default()
                },
            )
            .unwrap();

        let vp = session.get_viewport(0, 0, 0, 0, 0).unwrap();
        assert_eq!(vp[0].display, "₺1.250,50");
        assert!(vp[0].style.bold);
        assert_eq!(vp[0].style.text_color.as_deref(), Some("#059669"));
        assert!(vp[0].style.borders.top);

        let m_meta = session.merge_cells(0, 0, 0, 0, 2).unwrap();
        assert_eq!(m_meta.sheets[0].merges.len(), 1);
        let u_meta = session.unmerge_cells(0, 0, 0, 0, 2).unwrap();
        assert!(u_meta.sheets[0].merges.is_empty());

        let f_meta = session.set_freeze_panes(0, 1, 2).unwrap();
        assert_eq!(f_meta.sheets[0].freeze_rows, 1);
        assert_eq!(f_meta.sheets[0].freeze_cols, 2);

        let s_meta = session.add_sheet("Gelirler".into()).unwrap();
        assert_eq!(s_meta.sheets.len(), 2);
        assert_eq!(s_meta.active_sheet, 1);
        session.rename_sheet(1, "Bütçe".into()).unwrap();
        let d_meta = session.delete_sheet(1).unwrap();
        assert_eq!(d_meta.sheets.len(), 1);
    }

    #[test]
    fn sort_filter_and_charts() {
        let mut session = GridSession::new();
        session.set_cell(0, 0, 0, "Ürün".into(), None).unwrap();
        session.set_cell(0, 0, 1, "Satış".into(), None).unwrap();
        session.set_cell(0, 1, 0, "Kalem".into(), None).unwrap();
        session.set_cell(0, 1, 1, "50".into(), None).unwrap();
        session.set_cell(0, 2, 0, "Defter".into(), None).unwrap();
        session.set_cell(0, 2, 1, "120".into(), None).unwrap();
        session.set_cell(0, 3, 0, "Silgi".into(), None).unwrap();
        session.set_cell(0, 3, 1, "20".into(), None).unwrap();

        // Sort descending by Satış (col 1)
        session.sort_range(0, 0, 0, 3, 1, 1, false).unwrap();
        let vp = session.get_viewport(0, 0, 3, 0, 1).unwrap();
        assert_eq!(vp[2].display, "Defter"); // row 1 col 0
        assert_eq!(vp[3].display, "120"); // row 1 col 1

        // Filter Ürün to only Defter and Silgi
        let f_meta = session
            .apply_filter(0, 0, vec!["Defter".into(), "Silgi".into()])
            .unwrap();
        assert_eq!(f_meta.sheets[0].hidden_rows, vec![2]); // Kalem row hidden

        let c_meta = session.clear_filter(0).unwrap();
        assert!(c_meta.sheets[0].hidden_rows.is_empty());

        // Chart + chart data
        session
            .add_chart(
                0,
                ChartSpec {
                    id: "chart-1".into(),
                    chart_type: ChartType::Bar,
                    title: "Satış Grafiği".into(),
                    data_range: "A1:B4".into(),
                    x: 240.0,
                    y: 40.0,
                    width: 380.0,
                    height: 240.0,
                },
            )
            .unwrap();
        let chart_data = session.get_chart_data(0, "A1:B4").unwrap();
        assert_eq!(chart_data.categories, vec!["Defter", "Kalem", "Silgi"]);
        assert_eq!(chart_data.series[0].values, vec![120.0, 50.0, 20.0]);
    }

    #[test]
    fn xlsx_csv_pdf_export_and_recovery_roundtrip() {
        let root = make_temp_dir("io-rt");
        let paths = VeltroPaths::with_root(root.join("veltro"));
        paths.ensure_dirs().unwrap();

        let mut session = GridSession::new();
        session.set_cell(0, 0, 0, "Kategori".into(), None).unwrap();
        session.set_cell(0, 0, 1, "Tutar".into(), None).unwrap();
        session.set_cell(0, 1, 0, "Kira — İstanbul".into(), None).unwrap();
        session.set_cell(0, 1, 1, "15000".into(), None).unwrap();
        session.set_cell(0, 2, 0, "Toplam".into(), None).unwrap();
        session.set_cell(0, 2, 1, "=SUM(B2:B2)".into(), None).unwrap();

        let xlsx_path = root.join("rapor.xlsx");
        save_xlsx_with_paths(&mut session, &paths, &xlsx_path).unwrap();
        assert!(xlsx_path.exists());

        let mut loaded = GridSession::new();
        let meta = open_xlsx_with_paths(&mut loaded, &paths, &xlsx_path).unwrap();
        assert!(!meta.dirty);
        let vp = loaded.get_viewport(0, 0, 2, 0, 1).unwrap();
        assert_eq!(vp[5].display, "15000");

        let csv_path = root.join("rapor.csv");
        export_csv_to_path(&loaded, &csv_path, Some(0)).unwrap();
        let csv_bytes = fs::read_to_string(&csv_path).unwrap();
        assert!(csv_bytes.contains("Kira — İstanbul"));

        let mut csv_session = GridSession::new();
        import_csv_with_paths(&mut csv_session, &paths, &csv_path).unwrap();
        assert_eq!(
            csv_session.get_viewport(0, 1, 1, 1, 1).unwrap()[0].display,
            "15000"
        );

        let pdf_path = root.join("rapor.pdf");
        export_pdf_to_path(&loaded, &pdf_path).unwrap();
        let pdf_bytes = fs::read(&pdf_path).unwrap();
        assert!(pdf_bytes.starts_with(b"%PDF-"));

        // Settings & recovery
        let settings = AppSettings {
            theme: Theme::Dark,
            ribbon_collapsed: false,
            autosave_interval_secs: 30,
            dark_canvas: false,
        };
        save_settings_with_paths(&paths, &settings).unwrap();
        assert_eq!(get_settings_with_paths(&paths).unwrap(), settings);

        save_recovery_with_paths(&loaded, &paths, "grid-doc-1", "Rapor").unwrap();
        let recs = check_recovery_with_paths(&paths).unwrap();
        assert_eq!(recs.len(), 1);
        let mut recovered = GridSession::new();
        restore_recovery_with_paths(&mut recovered, &paths, "grid-doc-1").unwrap();
        assert_eq!(
            recovered.get_viewport(0, 2, 2, 1, 1).unwrap()[0].display,
            "15000"
        );
        clear_recovery_with_paths(&paths, "grid-doc-1").unwrap();
        assert!(check_recovery_with_paths(&paths).unwrap().is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn delta_undo_redo_cells_styles_and_sizes() {
        let mut session = GridSession::new();

        // Batch edit + single edit
        session
            .set_cells_batch(
                0,
                vec![
                    CellEdit { row: 0, col: 0, raw: "100".into() },
                    CellEdit { row: 1, col: 0, raw: "=A1*2".into() },
                ],
                None,
            )
            .unwrap();
        assert_eq!(session.get_viewport(0, 1, 1, 0, 0).unwrap()[0].display, "200");

        // Style + borders on empty cell C3 (2,2) and populated cell A1 (0,0)
        session
            .set_range_style(
                0,
                0,
                0,
                2,
                2,
                StylePatch {
                    bold: Some(true),
                    borders: Some(CellBorders {
                        top: true,
                        bottom: false,
                        left: false,
                        right: false,
                        color: None,
                    }),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(session.borders[0].contains_key(&(2, 2)));

        // Column width & row height
        session.set_col_width(0, 1, 175.0).unwrap();
        session.set_row_height(0, 3, 42.0).unwrap();
        assert_eq!(session.engine.get_col_width(0, 1).unwrap(), 175.0);
        assert_eq!(session.engine.get_row_height(0, 3).unwrap(), 42.0);

        // Undo row height -> removed
        session.undo().unwrap();
        assert_eq!(session.engine.get_row_height(0, 3).unwrap(), 24.0);
        // Undo col width -> removed
        session.undo().unwrap();
        assert_eq!(session.engine.get_col_width(0, 1).unwrap(), 104.0);
        // Undo style -> borders & bold cleared, sparse empty cell C3 removed
        session.undo().unwrap();
        assert!(!session.borders[0].contains_key(&(2, 2)));
        assert!(!session.engine.sheet(0).unwrap().cells.contains_key(&(2, 2)));
        // Undo batch -> cells cleared
        session.undo().unwrap();
        assert!(session.get_viewport(0, 0, 10, 0, 10).unwrap().is_empty());

        // Redo all 4 delta steps
        session.redo().unwrap();
        assert_eq!(session.get_viewport(0, 1, 1, 0, 0).unwrap()[0].display, "200");
        session.redo().unwrap();
        assert!(session.borders[0].contains_key(&(2, 2)));
        session.redo().unwrap();
        assert_eq!(session.engine.get_col_width(0, 1).unwrap(), 175.0);
        session.redo().unwrap();
        assert_eq!(session.engine.get_row_height(0, 3).unwrap(), 42.0);
    }

    #[test]
    fn sparse_viewport_with_border_only_cells_and_excel_scale() {
        let mut session = GridSession::new();
        session
            .set_cell(0, 1_048_575, 16_383, "XFD_MAX".into(), None)
            .unwrap();
        session
            .set_range_style(
                0,
                50,
                50,
                50,
                50,
                StylePatch {
                    borders: Some(CellBorders {
                        top: true,
                        bottom: true,
                        left: true,
                        right: true,
                        color: None,
                    }),
                    ..Default::default()
                },
            )
            .unwrap();

        let vp = session
            .get_viewport(0, 0, 1_048_575, 0, 16_383)
            .unwrap();
        assert_eq!(vp.len(), 2);
        assert_eq!((vp[0].row, vp[0].col), (50, 50));
        assert!(vp[0].style.borders.top);
        assert_eq!((vp[1].row, vp[1].col, vp[1].display.as_str()), (1_048_575, 16_383, "XFD_MAX"));
    }

    #[test]
    fn session_insert_delete_rows_cols_borders_formulas_and_edge() {
        let mut session = GridSession::new();
        session.set_cell(0, 0, 0, "10".into(), None).unwrap();
        session.set_cell(0, 1, 0, "25".into(), None).unwrap();
        session.set_cell(0, 2, 0, "=SUM(A1:A2)".into(), None).unwrap();
        session
            .set_range_style(
                0,
                1,
                0,
                1,
                0,
                StylePatch {
                    borders: Some(CellBorders {
                        bottom: true,
                        ..Default::default()
                    }),
                    ..Default::default()
                },
            )
            .unwrap();

        // Insert 1 row at index 1 -> A2 shifts to A3, formula becomes =SUM(A1:A3), border shifts to (2,0)
        session.insert_rows(0, 1, 1).unwrap();
        assert!(session.borders[0].contains_key(&(2, 0)));
        assert!(!session.borders[0].contains_key(&(1, 0)));
        let vp = session.get_viewport(0, 0, 5, 0, 0).unwrap();
        assert_eq!(vp.len(), 3);
        assert_eq!((vp[2].row, vp[2].raw.as_str(), vp[2].display.as_str()), (3, "=SUM(A1:A3)", "35"));

        // Insert 1 col at index 0 -> everything shifts to col 1
        session.insert_cols(0, 0, 1).unwrap();
        assert!(session.borders[0].contains_key(&(2, 1)));
        assert_eq!(session.find_edge_cell(0, 0, 1, 1, 0).unwrap(), (2, 1));
        assert_eq!(session.find_edge_cell(0, 2, 1, 1, 0).unwrap(), (3, 1));

        // Delete col 0 and row 1 -> back to original
        session.delete_cols(0, 0, 1).unwrap();
        session.delete_rows(0, 1, 1).unwrap();
        assert!(session.borders[0].contains_key(&(1, 0)));
        assert_eq!(session.get_viewport(0, 2, 2, 0, 0).unwrap()[0].display, "35");

        // Undo delete_rows restores inserted blank row
        session.undo().unwrap();
        assert!(session.borders[0].contains_key(&(2, 0)));
    }
}
