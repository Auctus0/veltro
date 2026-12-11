import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  createDefaultWordDocument,
  type AppSettings,
  type RecentFileEntry,
  type RecoverySnapshot,
  type WordDocument,
} from "../types/document.ts";

const BROWSER_RECENT_KEY = "veltro-write-browser-recent";
const BROWSER_SETTINGS_KEY = "veltro-write-browser-settings";
const BROWSER_RECOVERY_KEY = "veltro-write-browser-recovery";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Tarayıcı önizleme modunda depolama hatalarını yoksay
  }
}

export async function getInitialFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("get_initial_file");
}

export async function newDocument(): Promise<WordDocument> {
  if (!isTauriRuntime()) return createDefaultWordDocument();
  return invoke<WordDocument>("new_document");
}

export async function openDocx(path: string): Promise<WordDocument> {
  if (!isTauriRuntime()) {
    throw new Error("Tarayıcı önizleme modunda dosya yolu doğrudan açılamaz.");
  }
  return invoke<WordDocument>("open_docx", { path });
}

export async function saveDocx(path: string, doc: WordDocument): Promise<void> {
  if (!isTauriRuntime()) {
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = path.endsWith(".docx") ? path : `${path}.veltro.json`;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  await invoke<void>("save_docx", { path, doc });
}

export async function exportPdf(path: string, doc: WordDocument): Promise<void> {
  if (!isTauriRuntime()) {
    window.print();
    return;
  }
  await invoke<void>("export_pdf", { path, doc });
}

export async function getRecentFiles(): Promise<RecentFileEntry[]> {
  if (!isTauriRuntime()) {
    return readLocalJson<RecentFileEntry[]>(BROWSER_RECENT_KEY, []);
  }
  return invoke<RecentFileEntry[]>("get_recent_files");
}

export async function removeRecentFile(path: string): Promise<RecentFileEntry[]> {
  if (!isTauriRuntime()) {
    const next = readLocalJson<RecentFileEntry[]>(BROWSER_RECENT_KEY, []).filter(
      (item) => item.path !== path
    );
    writeLocalJson(BROWSER_RECENT_KEY, next);
    return next;
  }
  return invoke<RecentFileEntry[]>("remove_recent_file", { path });
}

export async function getSettings(): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return readLocalJson<AppSettings>(BROWSER_SETTINGS_KEY, {
      theme: "light",
      ribbon_collapsed: false,
      autosave_interval_secs: 30,
      dark_canvas: true,
    });
  }
  return invoke<AppSettings>("get_settings");
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  if (!isTauriRuntime()) {
    writeLocalJson(BROWSER_SETTINGS_KEY, settings);
    return;
  }
  await invoke<void>("save_settings", { settings });
}

export async function saveRecovery(
  docId: string,
  title: string,
  originalPath: string | null,
  doc: WordDocument
): Promise<void> {
  if (!isTauriRuntime()) {
    const snapshot: RecoverySnapshot = {
      doc_id: docId,
      app_id: "write",
      original_path: originalPath,
      title,
      updated_at: new Date().toISOString(),
      payload: doc,
    };
    writeLocalJson(BROWSER_RECOVERY_KEY, [snapshot]);
    return;
  }
  await invoke<void>("save_recovery", {
    docId,
    title,
    originalPath,
    doc,
  });
}

export async function checkRecovery(): Promise<RecoverySnapshot[]> {
  if (!isTauriRuntime()) {
    return readLocalJson<RecoverySnapshot[]>(BROWSER_RECOVERY_KEY, []);
  }
  return invoke<RecoverySnapshot[]>("check_recovery");
}

export async function clearRecovery(docId: string): Promise<void> {
  if (!isTauriRuntime()) {
    try {
      window.localStorage.removeItem(BROWSER_RECOVERY_KEY);
    } catch {
      // Yoksay
    }
    return;
  }
  await invoke<void>("clear_recovery", { docId });
}

export async function openNewWindow(filePath?: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(window.location.href, "_blank");
    return;
  }
  await invoke<void>("open_new_window", { filePath: filePath ?? null });
}

export async function pickOpenDocxPath(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await openDialog({
    title: "Belge Aç",
    multiple: false,
    filters: [{ name: "Word Belgesi", extensions: ["docx"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickSaveDocxPath(defaultName = "Adsız Belge.docx"): Promise<string | null> {
  if (!isTauriRuntime()) return defaultName;
  const selected = await saveDialog({
    title: "Belgeyi Kaydet",
    defaultPath: defaultName,
    filters: [{ name: "Word Belgesi", extensions: ["docx"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickExportPdfPath(defaultName = "Adsız Belge.pdf"): Promise<string | null> {
  if (!isTauriRuntime()) return defaultName;
  const selected = await saveDialog({
    title: "PDF Olarak Dışa Aktar",
    defaultPath: defaultName,
    filters: [{ name: "PDF Belgesi", extensions: ["pdf"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export interface FileAssociationResult {
  supported: boolean;
  registered: boolean;
  message: string;
}

export async function registerFileAssociations(): Promise<FileAssociationResult> {
  if (!isTauriRuntime()) {
    return {
      supported: false,
      registered: false,
      message: "Varsayılan uygulama kaydı yalnızca masaüstü uygulamasında desteklenir.",
    };
  }
  try {
    await invoke<unknown>("register_file_associations");
    return {
      supported: true,
      registered: true,
      message: "Veltro Write, .docx dosyaları için varsayılan uygulama olarak ayarlandı.",
    };
  } catch (err) {
    return {
      supported: false,
      registered: false,
      message:
        err instanceof Error ? err.message : "Dosya ilişkilendirmesi şu anda kullanılamıyor.",
    };
  }
}
