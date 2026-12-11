//! Documented Windows per-user (`HKCU`) file association registration for Veltro Office.
//!
//! Writes only to standard `HKCU\Software\Classes`, `HKCU\Software\Veltro\<App>\Capabilities`,
//! and `HKCU\Software\RegisteredApplications` keys, then notifies Windows Explorer via
//! `Shell32::SHChangeNotify`.

use std::path::Path;

use crate::app_id::AppId;
use crate::error::{CoreError, Result};

/// Metadata describing one file extension handled by a Veltro Office application.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileAssociationSpec {
    /// Extension with leading dot (e.g. `".docx"`).
    pub extension: &'static str,
    /// Windows ProgID (e.g. `"Veltro.Write.docx"`).
    pub prog_id: &'static str,
    /// Human-readable Turkish document type label.
    pub friendly_type_name: &'static str,
}

/// Application-level Windows registration metadata.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AppAssociationProfile {
    pub app_id: AppId,
    /// Subkey name under `Software\Veltro\<app_key>\Capabilities`.
    pub app_key: &'static str,
    /// Display name registered under `HKCU\Software\RegisteredApplications`.
    pub application_name: &'static str,
    /// Turkish description stored under `Capabilities\ApplicationDescription`.
    pub application_description: &'static str,
    /// Default executable filename (e.g. `"veltro-write.exe"`).
    pub executable_name: &'static str,
    /// File extensions owned by this app.
    pub associations: &'static [FileAssociationSpec],
}

/// A single registry string value write operation under `HKCU`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegistryValueWrite {
    /// Subkey relative to `HKEY_CURRENT_USER` (e.g. `r"Software\Classes\Veltro.Write.docx"`).
    pub subkey: String,
    /// Value name (`None` writes the `(Default)` value).
    pub value_name: Option<String>,
    /// String payload (`REG_SZ`).
    pub data: String,
}

/// Complete per-user registry write plan and summary for registering an app's file types.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AssociationPlan {
    pub profile: AppAssociationProfile,
    pub exe_path: String,
    pub writes: Vec<RegistryValueWrite>,
}

const WRITE_ASSOCIATIONS: &[FileAssociationSpec] = &[FileAssociationSpec {
    extension: ".docx",
    prog_id: "Veltro.Write.docx",
    friendly_type_name: "Veltro Write Belgesi",
}];

const GRID_ASSOCIATIONS: &[FileAssociationSpec] = &[
    FileAssociationSpec {
        extension: ".xlsx",
        prog_id: "Veltro.Grid.xlsx",
        friendly_type_name: "Veltro Grid Çalışma Kitabı",
    },
    FileAssociationSpec {
        extension: ".csv",
        prog_id: "Veltro.Grid.csv",
        friendly_type_name: "Veltro Grid CSV Dosyası",
    },
];

const DECK_ASSOCIATIONS: &[FileAssociationSpec] = &[FileAssociationSpec {
    extension: ".pptx",
    prog_id: "Veltro.Deck.pptx",
    friendly_type_name: "Veltro Deck Sunumu",
}];

/// Returns the static Windows association profile for a given [`AppId`].
pub const fn app_association_profile(app_id: AppId) -> AppAssociationProfile {
    match app_id {
        AppId::Write => AppAssociationProfile {
            app_id,
            app_key: "Write",
            application_name: "Veltro Write",
            application_description: "Veltro Write — Kurumsal Kelime İşlemci",
            executable_name: "veltro-write.exe",
            associations: WRITE_ASSOCIATIONS,
        },
        AppId::Grid => AppAssociationProfile {
            app_id,
            app_key: "Grid",
            application_name: "Veltro Grid",
            application_description: "Veltro Grid — Kurumsal Elektronik Tablo",
            executable_name: "veltro-grid.exe",
            associations: GRID_ASSOCIATIONS,
        },
        AppId::Deck => AppAssociationProfile {
            app_id,
            app_key: "Deck",
            application_name: "Veltro Deck",
            application_description: "Veltro Deck — Kurumsal Sunum Düzenleyici",
            executable_name: "veltro-deck.exe",
            associations: DECK_ASSOCIATIONS,
        },
    }
}

/// Formats the `DefaultIcon` registry value (`"<exe_path>",0`).
pub fn format_default_icon_value(exe_path: &Path) -> Result<String> {
    let cleaned = clean_exe_path(exe_path)?;
    Ok(format!("\"{cleaned}\",0"))
}

/// Formats the `shell\open\command` registry value (`"<exe_path>" "%1"`).
pub fn format_open_command(exe_path: &Path) -> Result<String> {
    let cleaned = clean_exe_path(exe_path)?;
    Ok(format!("\"{cleaned}\" \"%1\""))
}

fn clean_exe_path(exe_path: &Path) -> Result<String> {
    let raw = exe_path
        .to_str()
        .ok_or_else(|| CoreError::InvalidInput("executable path is not valid UTF-8".to_string()))?
        .trim();
    if raw.is_empty() {
        return Err(CoreError::InvalidInput(
            "executable path cannot be empty".to_string(),
        ));
    }
    // Strip Windows extended-length prefix (`\\?\`) if present so Explorer parses the path cleanly.
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(raw);
    Ok(stripped.to_string())
}

/// Builds the full list of `HKCU` registry writes required to register `app_id` for `exe_path`.
pub fn build_association_plan(app_id: AppId, exe_path: &Path) -> Result<AssociationPlan> {
    let profile = app_association_profile(app_id);
    let exe_str = clean_exe_path(exe_path)?;
    let default_icon = format!("\"{exe_str}\",0");
    let open_command = format!("\"{exe_str}\" \"%1\"");
    let capabilities_key = format!(r"Software\Veltro\{}\Capabilities", profile.app_key);
    let file_assoc_key = format!(r"{capabilities_key}\FileAssociations");

    let mut writes = Vec::new();

    // Capabilities & RegisteredApplications
    writes.push(RegistryValueWrite {
        subkey: capabilities_key.clone(),
        value_name: Some("ApplicationName".to_string()),
        data: profile.application_name.to_string(),
    });
    writes.push(RegistryValueWrite {
        subkey: capabilities_key.clone(),
        value_name: Some("ApplicationDescription".to_string()),
        data: profile.application_description.to_string(),
    });
    writes.push(RegistryValueWrite {
        subkey: r"Software\RegisteredApplications".to_string(),
        value_name: Some(profile.application_name.to_string()),
        data: capabilities_key,
    });

    for spec in profile.associations {
        let prog_id_key = format!(r"Software\Classes\{}", spec.prog_id);
        let ext_key = format!(r"Software\Classes\{}", spec.extension);
        let open_with_key = format!(r"{ext_key}\OpenWithProgids");

        // ProgID definition
        writes.push(RegistryValueWrite {
            subkey: prog_id_key.clone(),
            value_name: None,
            data: spec.friendly_type_name.to_string(),
        });
        writes.push(RegistryValueWrite {
            subkey: prog_id_key.clone(),
            value_name: Some("FriendlyTypeName".to_string()),
            data: spec.friendly_type_name.to_string(),
        });
        writes.push(RegistryValueWrite {
            subkey: format!(r"{prog_id_key}\DefaultIcon"),
            value_name: None,
            data: default_icon.clone(),
        });
        writes.push(RegistryValueWrite {
            subkey: format!(r"{prog_id_key}\shell\open\command"),
            value_name: None,
            data: open_command.clone(),
        });

        // Extension association + OpenWithProgids + Capabilities\FileAssociations
        writes.push(RegistryValueWrite {
            subkey: ext_key,
            value_name: None,
            data: spec.prog_id.to_string(),
        });
        writes.push(RegistryValueWrite {
            subkey: open_with_key,
            value_name: Some(spec.prog_id.to_string()),
            data: String::new(),
        });
        writes.push(RegistryValueWrite {
            subkey: file_assoc_key.clone(),
            value_name: Some(spec.extension.to_string()),
            data: spec.prog_id.to_string(),
        });
    }

    Ok(AssociationPlan {
        profile,
        exe_path: exe_str,
        writes,
    })
}

/// Registers documented `HKCU` file associations for `app_id` pointing at `exe_path`,
/// refreshes Explorer's icon cache, and returns a Turkish summary message.
pub fn register_windows_file_associations(app_id: AppId, exe_path: &Path) -> Result<String> {
    let plan = build_association_plan(app_id, exe_path)?;
    apply_association_plan(&plan)?;
    let exts: Vec<&str> = plan
        .profile
        .associations
        .iter()
        .map(|s| s.extension)
        .collect();
    Ok(format!(
        "{} dosya ilişkilendirmeleri kaydedildi ({}).",
        plan.profile.application_name,
        exts.join(", ")
    ))
}

/// Registers file associations for the currently running executable (`std::env::current_exe()`).
pub fn register_current_exe_associations(app_id: AppId) -> Result<String> {
    let exe = std::env::current_exe()
        .map_err(|err| CoreError::io(Path::new("<current_exe>"), err))?;
    register_windows_file_associations(app_id, &exe)
}

/// Opens Windows Settings -> Default Apps (`ms-settings:defaultapps`) so the user can
/// confirm or override `UserChoice` in one click if Windows 11 locks an extension.
pub fn open_windows_default_apps_settings() -> Result<()> {
    open_default_apps_impl()
}

#[cfg(windows)]
fn apply_association_plan(plan: &AssociationPlan) -> Result<()> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null, null_mut};

    const HKEY_CURRENT_USER: isize = 0x8000_0001_u32 as i32 as isize;
    const KEY_WRITE: u32 = 0x0002_0006;
    const REG_OPTION_NON_VOLATILE: u32 = 0;
    const REG_SZ: u32 = 1;
    const SHCNE_ASSOCCHANGED: i32 = 0x0800_0000;
    const SHCNF_IDLIST: u32 = 0x0000;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegCreateKeyExW(
            h_key: *mut c_void,
            lp_sub_key: *const u16,
            reserved: u32,
            lp_class: *mut u16,
            dw_options: u32,
            sam_desired: u32,
            lp_security_attributes: *const c_void,
            phk_result: *mut *mut c_void,
            lpdw_disposition: *mut u32,
        ) -> i32;

        fn RegSetValueExW(
            h_key: *mut c_void,
            lp_value_name: *const u16,
            reserved: u32,
            dw_type: u32,
            lp_data: *const u8,
            cb_data: u32,
        ) -> i32;

        fn RegCloseKey(h_key: *mut c_void) -> i32;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHChangeNotify(
            w_event_id: i32,
            u_flags: u32,
            dw_item1: *const c_void,
            dw_item2: *const c_void,
        );
    }

    fn to_wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    for entry in &plan.writes {
        let subkey_w = to_wide(&entry.subkey);
        let mut hkey: *mut c_void = null_mut();
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER as *mut c_void,
                subkey_w.as_ptr(),
                0,
                null_mut(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                null(),
                &mut hkey,
                null_mut(),
            )
        };
        if status != 0 {
            return Err(CoreError::io(
                Path::new(&entry.subkey),
                std::io::Error::from_raw_os_error(status),
            ));
        }

        let value_name_w = entry.value_name.as_deref().map(to_wide);
        let value_name_ptr = value_name_w.as_ref().map_or(null(), |v| v.as_ptr());
        let data_w = to_wide(&entry.data);
        let byte_len = u32::try_from(data_w.len() * std::mem::size_of::<u16>())
            .map_err(|_| CoreError::InvalidInput("registry string exceeds u32 length".into()))?;

        let set_status = unsafe {
            let res = RegSetValueExW(
                hkey,
                value_name_ptr,
                0,
                REG_SZ,
                data_w.as_ptr().cast::<u8>(),
                byte_len,
            );
            RegCloseKey(hkey);
            res
        };
        if set_status != 0 {
            return Err(CoreError::io(
                Path::new(&entry.subkey),
                std::io::Error::from_raw_os_error(set_status),
            ));
        }
    }

    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, null(), null());
    }

    Ok(())
}

#[cfg(not(windows))]
fn apply_association_plan(_plan: &AssociationPlan) -> Result<()> {
    Err(CoreError::InvalidInput(
        "Windows dosya ilişkilendirmesi yalnızca Windows üzerinde desteklenir.".to_string(),
    ))
}

#[cfg(windows)]
fn open_default_apps_impl() -> Result<()> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    Command::new("cmd")
        .args(["/C", "start", "", "ms-settings:defaultapps"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|err| CoreError::io(Path::new("ms-settings:defaultapps"), err))?;
    Ok(())
}

#[cfg(not(windows))]
fn open_default_apps_impl() -> Result<()> {
    Err(CoreError::InvalidInput(
        "Windows Varsayılan Uygulamalar ayarları yalnızca Windows üzerinde açılabilir."
            .to_string(),
    ))
}
