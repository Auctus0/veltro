import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppShell,
  FileBackstage,
  getNextTheme,
  ToastProvider,
  useDarkCanvas,
  useShortcuts,
  useTheme,
  useToast,
  type ThemeMode,
} from "@veltro/ui";
import { AppWindow, Play } from "lucide-react";
import { buildDeckRibbonTabs, type AlignMode } from "./components/DeckRibbon.tsx";
import { ContextMenu } from "./components/ContextMenu.tsx";
import { PresenterOverlay } from "./components/PresenterOverlay.tsx";
import { SlideElementRenderer } from "./components/SlideElementRenderer.tsx";
import { SlideStage, type ElementPreviewOverride } from "./components/SlideStage.tsx";
import { SlideThumbnails } from "./components/SlideThumbnails.tsx";
import { SpeakerNotes } from "./components/SpeakerNotes.tsx";
import {
  checkRecovery,
  clearRecovery,
  exportPdf,
  getInitialFile,
  getRecentFiles,
  getSettings,
  isTauriRuntime,
  newPresentation,
  openNewWindow,
  openPptx,
  pickExportPdfPath,
  pickOpenPptxPath,
  pickSavePptxPath,
  registerFileAssociations,
  removeRecentFile,
  savePptx,
  saveRecovery,
  saveSettings,
} from "./tauri/commands.ts";
import {
  createEmptyPresentation,
  createSlideFromLayout,
  defaultTextStyle,
  getSlideDimensions,
  getThemePreset,
  makeId,
  type AspectRatio,
  type Presentation,
  type RecentFileEntry,
  type RecoverySnapshot,
  type ShapeKind,
  type SlideData,
  type SlideElement,
  type SlideLayout,
  type SlideTextStyle,
  type SlideTransition,
} from "./types/presentation.ts";

const MAX_HISTORY = 60;

function makeDocId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `deck-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function fileNameFromPath(path: string | null): string {
  if (!path) return "Adsız Sunum";
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || "Adsız Sunum";
}

function formatIsoTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function clonePresentation(pres: Presentation): Presentation {
  return JSON.parse(JSON.stringify(pres)) as Presentation;
}

function cloneElementWithNewId(el: SlideElement, offset = 20, nextZ?: number): SlideElement {
  const cloned = JSON.parse(JSON.stringify(el)) as SlideElement;
  cloned.id = makeId("el");
  cloned.x = Math.round(cloned.x + offset);
  cloned.y = Math.round(cloned.y + offset);
  if (nextZ !== undefined) cloned.z_index = nextZ;
  return cloned;
}

function cloneSlideWithNewIds(slide: SlideData): SlideData {
  const cloned = JSON.parse(JSON.stringify(slide)) as SlideData;
  cloned.id = makeId("slide");
  cloned.elements = cloned.elements.map((el) => ({
    ...el,
    id: makeId("el"),
  }));
  return cloned;
}

function DeckWorkspace() {
  const { theme, setTheme } = useTheme("light", "veltro-deck-theme");
  const { darkCanvas, setDarkCanvas } = useDarkCanvas();
  const { showToast } = useToast();

  const [docId, setDocId] = useState<string>(() => makeDocId());
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [documentTitle, setDocumentTitle] = useState<string>("Adsız Sunum");
  const [isDirty, setIsDirty] = useState<boolean>(false);

  const [presentation, setPresentation] = useState<Presentation>(() =>
    createEmptyPresentation()
  );
  const [activeSlideIndex, setActiveSlideIndex] = useState<number>(0);
  const [selectedElementIds, setSelectedElementIds] = useState<string[]>([]);
  const [editingElementId, setEditingElementId] = useState<string | null>(null);
  const [clipboardElements, setClipboardElements] = useState<SlideElement[]>([]);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  const [past, setPast] = useState<Presentation[]>([]);
  const [future, setFuture] = useState<Presentation[]>([]);

  const [activeTab, setActiveTab] = useState<string>("giris");
  const [ribbonCollapsed, setRibbonCollapsed] = useState<boolean>(false);
  const [autosaveSecs, setAutosaveSecs] = useState<number>(30);
  const [backstageOpen, setBackstageOpen] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(100);
  const [notesCollapsed, setNotesCollapsed] = useState<boolean>(false);

  const [presenterStartIndex, setPresenterStartIndex] = useState<number | null>(null);
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);
  const [recoverySnapshot, setRecoverySnapshot] = useState<RecoverySnapshot | null>(null);
  const [defaultAppStatus, setDefaultAppStatus] = useState<string>("");

  const imageInputRef = useRef<HTMLInputElement>(null);
  const presRef = useRef<Presentation>(presentation);
  presRef.current = presentation;

  const currentSlide = presentation.slides[activeSlideIndex] ?? presentation.slides[0];
  const selectedSet = useMemo(() => new Set(selectedElementIds), [selectedElementIds]);
  const selectedElements = useMemo(
    () => currentSlide?.elements.filter((el) => selectedSet.has(el.id)) ?? [],
    [currentSlide, selectedSet]
  );
  const primarySelectedId = selectedElementIds[selectedElementIds.length - 1] ?? null;
  const selectedElement = useMemo(
    () => currentSlide?.elements.find((el) => el.id === primarySelectedId) ?? null,
    [currentSlide, primarySelectedId]
  );

  const refreshRecentFiles = useCallback(async () => {
    try {
      const entries = await getRecentFiles();
      setRecentFiles(entries);
    } catch {
      // Yoksay
    }
  }, []);

  const commitPresentation = useCallback(
    (updater: (prev: Presentation) => Presentation, recordHistory = true) => {
      setPresentation((prev) => {
        const next = updater(prev);
        if (recordHistory) {
          setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), clonePresentation(prev)]);
          setFuture([]);
        }
        return next;
      });
      setIsDirty(true);
    },
    []
  );

  const handleCommitElementsPatch = useCallback(
    (patches: Record<string, ElementPreviewOverride>, recordHistory = true) => {
      if (Object.keys(patches).length === 0) return;
      commitPresentation(
        (prev) => ({
          ...prev,
          slides: prev.slides.map((s, idx) => {
            if (idx !== activeSlideIndex) return s;
            return {
              ...s,
              elements: s.elements.map((el) => {
                const patch = patches[el.id];
                return patch ? { ...el, ...patch } : el;
              }),
            };
          }),
        }),
        recordHistory
      );
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setFuture((f) => [clonePresentation(presRef.current), ...f.slice(0, MAX_HISTORY - 1)]);
      setPresentation(previous);
      setActiveSlideIndex((idx) => Math.min(idx, Math.max(0, previous.slides.length - 1)));
      setSelectedElementIds([]);
      setEditingElementId(null);
      setIsDirty(true);
      return prevPast.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), clonePresentation(presRef.current)]);
      setPresentation(next);
      setActiveSlideIndex((idx) => Math.min(idx, Math.max(0, next.slides.length - 1)));
      setSelectedElementIds([]);
      setEditingElementId(null);
      setIsDirty(true);
      return prevFuture.slice(1);
    });
  }, []);

  const applyLoadedPresentation = useCallback(
    (loaded: Presentation, path: string | null, title: string) => {
      const normalized =
        loaded.slides.length > 0 ? loaded : createEmptyPresentation();
      setPresentation(normalized);
      setActiveSlideIndex(0);
      setSelectedElementIds([]);
      setEditingElementId(null);
      setPast([]);
      setFuture([]);
      setCurrentPath(path);
      setDocumentTitle(title);
      setIsDirty(false);
    },
    []
  );

  const handleOpenPath = useCallback(
    async (path: string) => {
      try {
        const loaded = await openPptx(path);
        applyLoadedPresentation(loaded, path, fileNameFromPath(path));
        await refreshRecentFiles();
        showToast({
          title: "Sunum açıldı",
          message: fileNameFromPath(path),
          variant: "success",
        });
      } catch (err) {
        showToast({
          title: "Sunum açılamadı",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        });
      }
    },
    [applyLoadedPresentation, refreshRecentFiles, showToast]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const settings = await getSettings();
        if (!cancelled) {
          setTheme(settings.theme);
          if (typeof settings.dark_canvas === "boolean") {
            setDarkCanvas(settings.dark_canvas);
          }
          setRibbonCollapsed(settings.ribbon_collapsed);
          setAutosaveSecs(settings.autosave_interval_secs || 30);
        }
      } catch {
        // Varsayılan ayarları koru
      }

      await refreshRecentFiles();

      try {
        const initialFile = await getInitialFile();
        if (initialFile && !cancelled) {
          await handleOpenPath(initialFile);
          return;
        }
      } catch {
        // Yoksay
      }

      try {
        const snapshots = await checkRecovery();
        if (!cancelled && snapshots.length > 0) {
          setRecoverySnapshot(snapshots[0]);
        }
      } catch {
        // Yoksay
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [handleOpenPath, refreshRecentFiles, setDarkCanvas, setTheme]);

  useEffect(() => {
    if (!isDirty) return;
    const interval = window.setInterval(() => {
      void saveRecovery(docId, documentTitle, currentPath, presRef.current).catch(() => {});
    }, autosaveSecs * 1000);
    return () => window.clearInterval(interval);
  }, [autosaveSecs, currentPath, docId, documentTitle, isDirty]);

  const handleThemeChange = useCallback(
    (nextTheme: ThemeMode) => {
      setTheme(nextTheme);
      void saveSettings({
        theme: nextTheme,
        ribbon_collapsed: ribbonCollapsed,
        autosave_interval_secs: autosaveSecs,
        dark_canvas: darkCanvas,
      }).catch(() => {});
    },
    [autosaveSecs, darkCanvas, ribbonCollapsed, setTheme]
  );

  const handleDarkCanvasChange = useCallback(
    (enabled: boolean) => {
      setDarkCanvas(enabled);
      void saveSettings({
        theme,
        ribbon_collapsed: ribbonCollapsed,
        autosave_interval_secs: autosaveSecs,
        dark_canvas: enabled,
      }).catch(() => {});
    },
    [autosaveSecs, ribbonCollapsed, setDarkCanvas, theme]
  );

  const handleRibbonCollapsedChange = useCallback(
    (collapsed: boolean) => {
      setRibbonCollapsed(collapsed);
      void saveSettings({
        theme,
        ribbon_collapsed: collapsed,
        autosave_interval_secs: autosaveSecs,
        dark_canvas: darkCanvas,
      }).catch(() => {});
    },
    [autosaveSecs, darkCanvas, theme]
  );

  const handleNewPresentation = useCallback(async () => {
    try {
      const pres = await newPresentation();
      await clearRecovery(docId).catch(() => {});
      setDocId(makeDocId());
      applyLoadedPresentation(pres, null, "Adsız Sunum");
      showToast({ title: "Yeni sunum oluşturuldu", variant: "info" });
    } catch (err) {
      showToast({
        title: "Yeni sunum oluşturulamadı",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [applyLoadedPresentation, docId, showToast]);

  const handleOpenDialog = useCallback(async () => {
    if (!isTauriRuntime()) {
      showToast({
        title: "Masaüstü özelliği",
        message: "Tarayıcı önizleme modunda .pptx açma işlemi masaüstü uygulamasında çalışır.",
        variant: "info",
      });
      return;
    }
    const picked = await pickOpenPptxPath();
    if (picked) {
      await handleOpenPath(picked);
    }
  }, [handleOpenPath, showToast]);

  const handleSaveAs = useCallback(async () => {
    const defaultName = currentPath ?? `${documentTitle.replace(/\.pptx$/i, "")}.pptx`;
    const picked = await pickSavePptxPath(defaultName);
    if (!picked) return;
    try {
      await savePptx(picked, presRef.current);
      setCurrentPath(picked);
      setDocumentTitle(fileNameFromPath(picked));
      setIsDirty(false);
      await clearRecovery(docId).catch(() => {});
      await refreshRecentFiles();
      showToast({
        title: "Sunum kaydedildi",
        message: fileNameFromPath(picked),
        variant: "success",
      });
    } catch (err) {
      showToast({
        title: "Kaydetme hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [currentPath, docId, documentTitle, refreshRecentFiles, showToast]);

  const handleSave = useCallback(async () => {
    if (!currentPath) {
      await handleSaveAs();
      return;
    }
    try {
      await savePptx(currentPath, presRef.current);
      setIsDirty(false);
      await clearRecovery(docId).catch(() => {});
      await refreshRecentFiles();
      showToast({
        title: "Sunum kaydedildi",
        message: fileNameFromPath(currentPath),
        variant: "success",
      });
    } catch (err) {
      showToast({
        title: "Kaydetme hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [currentPath, docId, handleSaveAs, refreshRecentFiles, showToast]);

  const handleExportPdf = useCallback(async () => {
    const baseName = documentTitle.replace(/\.pptx$/i, "");
    const picked = await pickExportPdfPath(`${baseName}.pdf`);
    if (!picked) return;
    try {
      await exportPdf(picked, presRef.current);
      if (isTauriRuntime()) {
        showToast({
          title: "PDF dışa aktarıldı",
          message: fileNameFromPath(picked),
          variant: "success",
        });
      }
    } catch (err) {
      showToast({
        title: "PDF dışa aktarma hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [documentTitle, showToast]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  const handleRestoreRecovery = useCallback(() => {
    if (!recoverySnapshot) return;
    applyLoadedPresentation(
      recoverySnapshot.payload,
      recoverySnapshot.original_path,
      recoverySnapshot.title || "Kurtarılan Sunum"
    );
    setDocId(recoverySnapshot.doc_id);
    setIsDirty(true);
    setRecoverySnapshot(null);
    showToast({ title: "Kurtarma sunumu geri yüklendi", variant: "success" });
  }, [applyLoadedPresentation, recoverySnapshot, showToast]);

  const handleDismissRecovery = useCallback(async () => {
    if (!recoverySnapshot) return;
    const id = recoverySnapshot.doc_id;
    setRecoverySnapshot(null);
    await clearRecovery(id).catch(() => {});
  }, [recoverySnapshot]);

  // Slide Management
  const handleAddSlide = useCallback(
    (layout: SlideLayout) => {
      const newSlide = createSlideFromLayout(
        layout,
        presRef.current.aspect_ratio,
        presRef.current.theme_id
      );
      const insertAt = activeSlideIndex + 1;
      commitPresentation((prev) => {
        const slides = [...prev.slides];
        slides.splice(insertAt, 0, newSlide);
        return { ...prev, slides };
      });
      setActiveSlideIndex(insertAt);
      setSelectedElementIds([]);
      setEditingElementId(null);
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleDuplicateSlide = useCallback(
    (index = activeSlideIndex) => {
      const target = presRef.current.slides[index];
      if (!target) return;
      const copy = cloneSlideWithNewIds(target);
      const insertAt = index + 1;
      commitPresentation((prev) => {
        const slides = [...prev.slides];
        slides.splice(insertAt, 0, copy);
        return { ...prev, slides };
      });
      setActiveSlideIndex(insertAt);
      setSelectedElementIds([]);
      setEditingElementId(null);
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleDeleteSlide = useCallback(
    (index = activeSlideIndex) => {
      if (presRef.current.slides.length <= 1) return;
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.filter((_, idx) => idx !== index),
      }));
      setActiveSlideIndex((curr) => {
        if (index < curr) return curr - 1;
        if (index === curr) return Math.max(0, curr - 1);
        return curr;
      });
      setSelectedElementIds([]);
      setEditingElementId(null);
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleReorderSlide = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      commitPresentation((prev) => {
        const slides = [...prev.slides];
        const [moved] = slides.splice(fromIndex, 1);
        if (!moved) return prev;
        slides.splice(toIndex, 0, moved);
        return { ...prev, slides };
      });
      setActiveSlideIndex(toIndex);
    },
    [commitPresentation]
  );

  // Element Creation & Editing
  const nextZIndex = useCallback((): number => {
    const els = currentSlide?.elements ?? [];
    return els.reduce((max, el) => Math.max(max, el.z_index), 0) + 1;
  }, [currentSlide]);

  const appendElement = useCallback(
    (element: SlideElement) => {
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === activeSlideIndex ? { ...s, elements: [...s.elements, element] } : s
        ),
      }));
      setSelectedElementIds([element.id]);
      setEditingElementId(null);
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleAddTextBox = useCallback(() => {
    const dims = getSlideDimensions(presRef.current.aspect_ratio);
    const theme = getThemePreset(presRef.current.theme_id);
    const w = 320;
    const h = 90;
    appendElement({
      id: makeId("el"),
      x: Math.round((dims.width - w) / 2),
      y: Math.round((dims.height - h) / 2),
      width: w,
      height: h,
      rotation: 0,
      z_index: nextZIndex(),
      kind: {
        TextBox: {
          text: "Metin kutusu",
          text_style: defaultTextStyle({
            font_size_pt: 20,
            color: theme.titleColor,
            align: "Left",
          }),
          fill: null,
          stroke: theme.borderColor,
        },
      },
    });
  }, [appendElement, nextZIndex]);

  const handleAddShape = useCallback(
    (shapeKind: ShapeKind) => {
      const dims = getSlideDimensions(presRef.current.aspect_ratio);
      const theme = getThemePreset(presRef.current.theme_id);
      const w = shapeKind === "Line" ? 240 : 180;
      const h = shapeKind === "Line" ? 24 : 120;
      appendElement({
        id: makeId("el"),
        x: Math.round((dims.width - w) / 2),
        y: Math.round((dims.height - h) / 2),
        width: w,
        height: h,
        rotation: 0,
        z_index: nextZIndex(),
        kind: {
          Shape: {
            shape_kind: shapeKind,
            fill: shapeKind === "Line" ? null : theme.accentColor,
            stroke: shapeKind === "Line" ? theme.accentColor : theme.borderColor,
            stroke_width: shapeKind === "Line" ? 3 : 1.5,
            text: "",
            text_style: defaultTextStyle({
              font_size_pt: 16,
              bold: true,
              color: "#FFFFFF",
              align: "Center",
            }),
          },
        },
      });
    },
    [appendElement, nextZIndex]
  );

  const handleAddTable = useCallback(
    (rowsCount: number, colsCount: number) => {
      const dims = getSlideDimensions(presRef.current.aspect_ratio);
      const theme = getThemePreset(presRef.current.theme_id);
      const rows = Array.from({ length: rowsCount }, (_, r) =>
        Array.from({ length: colsCount }, (__, c) =>
          r === 0 ? `Başlık ${c + 1}` : ""
        )
      );
      const w = Math.min(dims.width - 80, Math.max(320, colsCount * 130));
      const h = Math.min(dims.height - 80, Math.max(140, rowsCount * 46));
      appendElement({
        id: makeId("el"),
        x: Math.round((dims.width - w) / 2),
        y: Math.round((dims.height - h) / 2),
        width: w,
        height: h,
        rotation: 0,
        z_index: nextZIndex(),
        kind: {
          Table: {
            rows,
            header_fill: theme.accentColor,
            cell_fill: "#FFFFFF",
            text_color: "#242424",
          },
        },
      });
    },
    [appendElement, nextZIndex]
  );

  const handleImageFileSelected = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const comma = result.indexOf(",");
        const base64 = comma >= 0 ? result.slice(comma + 1) : result;
        const dims = getSlideDimensions(presRef.current.aspect_ratio);
        const img = new Image();
        img.onload = () => {
          const maxW = dims.width * 0.65;
          const maxH = dims.height * 0.65;
          const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
          const w = Math.max(60, Math.round(img.width * ratio));
          const h = Math.max(60, Math.round(img.height * ratio));
          appendElement({
            id: makeId("el"),
            x: Math.round((dims.width - w) / 2),
            y: Math.round((dims.height - h) / 2),
            width: w,
            height: h,
            rotation: 0,
            z_index: nextZIndex(),
            kind: {
              Image: {
                data_base64: base64,
                mime: file.type || "image/png",
              },
            },
          });
        };
        img.src = result;
      };
      reader.readAsDataURL(file);
    },
    [appendElement, nextZIndex]
  );

  const handleUpdateTextStyle = useCallback(
    (patch: Partial<SlideTextStyle>) => {
      if (selectedElementIds.length === 0) return;
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => {
          if (idx !== activeSlideIndex) return s;
          return {
            ...s,
            elements: s.elements.map((el) => {
              if (!selectedSet.has(el.id)) return el;
              if ("TextBox" in el.kind) {
                return {
                  ...el,
                  kind: {
                    TextBox: {
                      ...el.kind.TextBox,
                      text_style: { ...el.kind.TextBox.text_style, ...patch },
                    },
                  },
                };
              }
              if ("Shape" in el.kind) {
                return {
                  ...el,
                  kind: {
                    Shape: {
                      ...el.kind.Shape,
                      text_style: { ...el.kind.Shape.text_style, ...patch },
                    },
                  },
                };
              }
              return el;
            }),
          };
        }),
      }));
    },
    [activeSlideIndex, commitPresentation, selectedElementIds.length, selectedSet]
  );

  const handleUpdateFillColor = useCallback(
    (color: string | null) => {
      if (selectedElementIds.length === 0) return;
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => {
          if (idx !== activeSlideIndex) return s;
          return {
            ...s,
            elements: s.elements.map((el) => {
              if (!selectedSet.has(el.id)) return el;
              if ("TextBox" in el.kind) {
                return { ...el, kind: { TextBox: { ...el.kind.TextBox, fill: color } } };
              }
              if ("Shape" in el.kind) {
                return { ...el, kind: { Shape: { ...el.kind.Shape, fill: color } } };
              }
              if ("Table" in el.kind) {
                return { ...el, kind: { Table: { ...el.kind.Table, header_fill: color } } };
              }
              return el;
            }),
          };
        }),
      }));
    },
    [activeSlideIndex, commitPresentation, selectedElementIds.length, selectedSet]
  );

  const handleUpdateStrokeColor = useCallback(
    (color: string | null) => {
      if (selectedElementIds.length === 0) return;
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => {
          if (idx !== activeSlideIndex) return s;
          return {
            ...s,
            elements: s.elements.map((el) => {
              if (!selectedSet.has(el.id)) return el;
              if ("TextBox" in el.kind) {
                return { ...el, kind: { TextBox: { ...el.kind.TextBox, stroke: color } } };
              }
              if ("Shape" in el.kind) {
                return { ...el, kind: { Shape: { ...el.kind.Shape, stroke: color } } };
              }
              return el;
            }),
          };
        }),
      }));
    },
    [activeSlideIndex, commitPresentation, selectedElementIds.length, selectedSet]
  );

  const handleUpdateElementText = useCallback(
    (id: string, nextText: string) => {
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => {
          if (idx !== activeSlideIndex) return s;
          return {
            ...s,
            elements: s.elements.map((el) => {
              if (el.id !== id) return el;
              if ("TextBox" in el.kind) {
                return { ...el, kind: { TextBox: { ...el.kind.TextBox, text: nextText } } };
              }
              if ("Shape" in el.kind) {
                return { ...el, kind: { Shape: { ...el.kind.Shape, text: nextText } } };
              }
              return el;
            }),
          };
        }),
      }));
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleUpdateTableCell = useCallback(
    (id: string, row: number, col: number, value: string) => {
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => {
          if (idx !== activeSlideIndex) return s;
          return {
            ...s,
            elements: s.elements.map((el) => {
              if (el.id !== id || !("Table" in el.kind)) return el;
              const nextRows = el.kind.Table.rows.map((r, rIdx) =>
                rIdx === row ? r.map((c, cIdx) => (cIdx === col ? value : c)) : r
              );
              return { ...el, kind: { Table: { ...el.kind.Table, rows: nextRows } } };
            }),
          };
        }),
      }));
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleReorderZ = useCallback(
    (action: "forward" | "backward" | "front" | "back") => {
      if (selectedElementIds.length === 0) return;
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => {
          if (idx !== activeSlideIndex) return s;
          const ordered = [...s.elements].sort((a, b) => a.z_index - b.z_index);
          let nextOrdered: SlideElement[];
          if (action === "front") {
            const unselected = ordered.filter((el) => !selectedSet.has(el.id));
            const selected = ordered.filter((el) => selectedSet.has(el.id));
            nextOrdered = [...unselected, ...selected];
          } else if (action === "back") {
            const selected = ordered.filter((el) => selectedSet.has(el.id));
            const unselected = ordered.filter((el) => !selectedSet.has(el.id));
            nextOrdered = [...selected, ...unselected];
          } else if (action === "forward") {
            nextOrdered = [...ordered];
            for (let i = nextOrdered.length - 2; i >= 0; i--) {
              if (selectedSet.has(nextOrdered[i].id) && !selectedSet.has(nextOrdered[i + 1].id)) {
                [nextOrdered[i], nextOrdered[i + 1]] = [nextOrdered[i + 1], nextOrdered[i]];
              }
            }
          } else {
            nextOrdered = [...ordered];
            for (let i = 1; i < nextOrdered.length; i++) {
              if (selectedSet.has(nextOrdered[i].id) && !selectedSet.has(nextOrdered[i - 1].id)) {
                [nextOrdered[i - 1], nextOrdered[i]] = [nextOrdered[i], nextOrdered[i - 1]];
              }
            }
          }
          const reindexed = nextOrdered.map((el, i) => ({ ...el, z_index: i + 1 }));
          return { ...s, elements: reindexed };
        }),
      }));
    },
    [activeSlideIndex, commitPresentation, selectedElementIds.length, selectedSet]
  );

  const handleAlignElements = useCallback(
    (alignment: AlignMode) => {
      if (selectedElements.length === 0) return;
      const slideDims = getSlideDimensions(presRef.current.aspect_ratio);

      const useCanvasBounds = selectedElements.length === 1;
      const minX = useCanvasBounds ? 0 : Math.min(...selectedElements.map((el) => el.x));
      const maxX = useCanvasBounds
        ? slideDims.width
        : Math.max(...selectedElements.map((el) => el.x + el.width));
      const minY = useCanvasBounds ? 0 : Math.min(...selectedElements.map((el) => el.y));
      const maxY = useCanvasBounds
        ? slideDims.height
        : Math.max(...selectedElements.map((el) => el.y + el.height));

      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;

      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => {
          if (idx !== activeSlideIndex) return s;
          return {
            ...s,
            elements: s.elements.map((el) => {
              if (!selectedSet.has(el.id)) return el;
              switch (alignment) {
                case "left":
                  return { ...el, x: Math.round(minX) };
                case "center":
                  return { ...el, x: Math.round(centerX - el.width / 2) };
                case "right":
                  return { ...el, x: Math.round(maxX - el.width) };
                case "top":
                  return { ...el, y: Math.round(minY) };
                case "middle":
                  return { ...el, y: Math.round(centerY - el.height / 2) };
                case "bottom":
                  return { ...el, y: Math.round(maxY - el.height) };
              }
            }),
          };
        }),
      }));
    },
    [activeSlideIndex, commitPresentation, selectedElements, selectedSet]
  );

  const handleDeleteElements = useCallback(() => {
    if (selectedElementIds.length === 0) return;
    commitPresentation((prev) => ({
      ...prev,
      slides: prev.slides.map((s, idx) =>
        idx === activeSlideIndex
          ? { ...s, elements: s.elements.filter((el) => !selectedSet.has(el.id)) }
          : s
      ),
    }));
    setSelectedElementIds([]);
    setEditingElementId(null);
  }, [activeSlideIndex, commitPresentation, selectedElementIds.length, selectedSet]);

  const handleCopyElements = useCallback(() => {
    if (selectedElements.length === 0) return;
    const sorted = [...selectedElements].sort((a, b) => a.z_index - b.z_index);
    setClipboardElements(JSON.parse(JSON.stringify(sorted)) as SlideElement[]);
  }, [selectedElements]);

  const handleCutElements = useCallback(() => {
    if (selectedElements.length === 0) return;
    const sorted = [...selectedElements].sort((a, b) => a.z_index - b.z_index);
    setClipboardElements(JSON.parse(JSON.stringify(sorted)) as SlideElement[]);
    handleDeleteElements();
  }, [handleDeleteElements, selectedElements]);

  const handlePasteElements = useCallback(() => {
    if (clipboardElements.length === 0) return;
    let z = nextZIndex();
    const pasted = clipboardElements.map((el) => cloneElementWithNewId(el, 24, z++));
    commitPresentation((prev) => ({
      ...prev,
      slides: prev.slides.map((s, idx) =>
        idx === activeSlideIndex ? { ...s, elements: [...s.elements, ...pasted] } : s
      ),
    }));
    setSelectedElementIds(pasted.map((el) => el.id));
    setEditingElementId(null);
  }, [activeSlideIndex, clipboardElements, commitPresentation, nextZIndex]);

  const handleDuplicateElements = useCallback(() => {
    if (selectedElements.length === 0) return;
    const sorted = [...selectedElements].sort((a, b) => a.z_index - b.z_index);
    let z = nextZIndex();
    const duplicated = sorted.map((el) => cloneElementWithNewId(el, 24, z++));
    commitPresentation((prev) => ({
      ...prev,
      slides: prev.slides.map((s, idx) =>
        idx === activeSlideIndex ? { ...s, elements: [...s.elements, ...duplicated] } : s
      ),
    }));
    setSelectedElementIds(duplicated.map((el) => el.id));
    setEditingElementId(null);
  }, [activeSlideIndex, commitPresentation, nextZIndex, selectedElements]);

  const handleSelectAllElements = useCallback(() => {
    if (!currentSlide || editingElementId) return;
    setSelectedElementIds(currentSlide.elements.map((el) => el.id));
  }, [currentSlide, editingElementId]);

  // Design & Transitions
  const handleChangeAspectRatio = useCallback(
    (aspectRatio: AspectRatio) => {
      if (presRef.current.aspect_ratio === aspectRatio) return;
      const oldDims = getSlideDimensions(presRef.current.aspect_ratio);
      const newDims = getSlideDimensions(aspectRatio);
      const sx = newDims.width / oldDims.width;
      const sy = newDims.height / oldDims.height;

      commitPresentation((prev) => ({
        ...prev,
        aspect_ratio: aspectRatio,
        slides: prev.slides.map((s) => ({
          ...s,
          elements: s.elements.map((el) => ({
            ...el,
            x: Math.round(el.x * sx),
            y: Math.round(el.y * sy),
            width: Math.round(el.width * sx),
            height: Math.round(el.height * sy),
          })),
        })),
      }));
    },
    [commitPresentation]
  );

  const handleApplyTheme = useCallback(
    (themeId: string) => {
      const preset = getThemePreset(themeId);
      commitPresentation((prev) => ({
        ...prev,
        theme_id: themeId,
        slides: prev.slides.map((s) => ({
          ...s,
          background_color: preset.backgroundColor,
          elements: s.elements.map((el) => {
            if ("TextBox" in el.kind) {
              const isTitle = (el.kind.TextBox.text_style.font_size_pt ?? 18) >= 26;
              return {
                ...el,
                kind: {
                  TextBox: {
                    ...el.kind.TextBox,
                    fill: el.kind.TextBox.fill ? preset.surfaceColor : null,
                    stroke: el.kind.TextBox.stroke ? preset.borderColor : null,
                    text_style: {
                      ...el.kind.TextBox.text_style,
                      color: isTitle ? preset.titleColor : preset.bodyColor,
                    },
                  },
                },
              };
            }
            if ("Table" in el.kind) {
              return {
                ...el,
                kind: {
                  Table: {
                    ...el.kind.Table,
                    header_fill: preset.accentColor,
                  },
                },
              };
            }
            return el;
          }),
        })),
      }));
    },
    [commitPresentation]
  );

  const handleChangeSlideBackground = useCallback(
    (color: string) => {
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === activeSlideIndex ? { ...s, background_color: color } : s
        ),
      }));
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleChangeTransition = useCallback(
    (transition: SlideTransition) => {
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === activeSlideIndex ? { ...s, transition } : s
        ),
      }));
    },
    [activeSlideIndex, commitPresentation]
  );

  const handleApplyTransitionToAll = useCallback(() => {
    const t = currentSlide?.transition ?? "None";
    commitPresentation((prev) => ({
      ...prev,
      slides: prev.slides.map((s) => ({ ...s, transition: t })),
    }));
    showToast({ title: "Geçiş tüm slaytlara uygulandı", variant: "success" });
  }, [commitPresentation, currentSlide?.transition, showToast]);

  const handleNotesChange = useCallback(
    (notes: string) => {
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === activeSlideIndex ? { ...s, notes } : s
        ),
      }));
    },
    [activeSlideIndex, commitPresentation]
  );

  const nudgeSelected = useCallback(
    (dx: number, dy: number) => {
      if (selectedElementIds.length === 0) return;
      commitPresentation((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => {
          if (idx !== activeSlideIndex) return s;
          return {
            ...s,
            elements: s.elements.map((el) =>
              selectedSet.has(el.id) ? { ...el, x: el.x + dx, y: el.y + dy } : el
            ),
          };
        }),
      }));
    },
    [activeSlideIndex, commitPresentation, selectedElementIds.length, selectedSet]
  );

  // Keyboard Shortcuts
  const isPresenting = presenterStartIndex !== null;
  useShortcuts(
    [
      { key: "s", mod: true, allowInInputs: true, handler: () => void handleSave() },
      { key: "o", mod: true, allowInInputs: true, handler: () => void handleOpenDialog() },
      { key: "n", mod: true, allowInInputs: true, handler: () => void handleNewPresentation() },
      { key: "z", mod: true, handler: handleUndo },
      { key: "y", mod: true, handler: handleRedo },
      { key: "z", mod: true, shift: true, handler: handleRedo },
      { key: "x", mod: true, handler: handleCutElements },
      { key: "c", mod: true, handler: handleCopyElements },
      { key: "v", mod: true, handler: handlePasteElements },
      { key: "d", mod: true, handler: handleDuplicateElements },
      { key: "a", mod: true, handler: handleSelectAllElements },
      {
        key: "b",
        mod: true,
        handler: () => {
          if (!selectedElement) return;
          const bold =
            "TextBox" in selectedElement.kind
              ? selectedElement.kind.TextBox.text_style.bold
              : "Shape" in selectedElement.kind
              ? selectedElement.kind.Shape.text_style.bold
              : false;
          handleUpdateTextStyle({ bold: !bold });
        },
      },
      {
        key: "i",
        mod: true,
        handler: () => {
          if (!selectedElement) return;
          const italic =
            "TextBox" in selectedElement.kind
              ? selectedElement.kind.TextBox.text_style.italic
              : "Shape" in selectedElement.kind
              ? selectedElement.kind.Shape.text_style.italic
              : false;
          handleUpdateTextStyle({ italic: !italic });
        },
      },
      {
        key: "u",
        mod: true,
        handler: () => {
          if (!selectedElement) return;
          const underline =
            "TextBox" in selectedElement.kind
              ? selectedElement.kind.TextBox.text_style.underline
              : "Shape" in selectedElement.kind
              ? selectedElement.kind.Shape.text_style.underline
              : false;
          handleUpdateTextStyle({ underline: !underline });
        },
      },
      {
        key: "Delete",
        handler: () => {
          if (selectedElementIds.length > 0 && !editingElementId) handleDeleteElements();
        },
      },
      {
        key: "Backspace",
        handler: () => {
          if (selectedElementIds.length > 0 && !editingElementId) handleDeleteElements();
        },
      },
      { key: "ArrowLeft", handler: () => nudgeSelected(-2, 0) },
      { key: "ArrowRight", handler: () => nudgeSelected(2, 0) },
      { key: "ArrowUp", handler: () => nudgeSelected(0, -2) },
      { key: "ArrowDown", handler: () => nudgeSelected(0, 2) },
      { key: "ArrowLeft", shift: true, handler: () => nudgeSelected(-12, 0) },
      { key: "ArrowRight", shift: true, handler: () => nudgeSelected(12, 0) },
      { key: "ArrowUp", shift: true, handler: () => nudgeSelected(0, -12) },
      { key: "ArrowDown", shift: true, handler: () => nudgeSelected(0, 12) },
      {
        key: "F5",
        allowInInputs: true,
        handler: () => setPresenterStartIndex(0),
      },
      {
        key: "F5",
        shift: true,
        allowInInputs: true,
        handler: () => setPresenterStartIndex(activeSlideIndex),
      },
    ],
    !backstageOpen && !isPresenting
  );

  const handleSelectSlideFromThumbs = useCallback((idx: number) => {
    setActiveSlideIndex(idx);
    setSelectedElementIds([]);
    setEditingElementId(null);
  }, []);

  const handleAddDefaultSlide = useCallback(() => {
    handleAddSlide("TitleAndContent");
  }, [handleAddSlide]);

  const handleContextMenuRequest = useCallback(
    (x: number, y: number, targetElementId: string | null) => {
      if (targetElementId && !selectedSet.has(targetElementId)) {
        setSelectedElementIds([targetElementId]);
        setEditingElementId(null);
      }
      setContextMenu({ x, y });
    },
    [selectedSet]
  );

  const ribbonTabs = useMemo(
    () =>
      buildDeckRibbonTabs({
        theme,
        activeSlideIndex,
        slideCount: presentation.slides.length,
        aspectRatio: presentation.aspect_ratio,
        themeId: presentation.theme_id,
        slideBackground: currentSlide?.background_color ?? "#FFFFFF",
        slideTransition: currentSlide?.transition ?? "None",
        selectedElement,
        selectedCount: selectedElementIds.length,
        onAddSlide: handleAddSlide,
        onDuplicateSlide: () => handleDuplicateSlide(activeSlideIndex),
        onDeleteSlide: () => handleDeleteSlide(activeSlideIndex),
        onUpdateTextStyle: handleUpdateTextStyle,
        onUpdateFillColor: handleUpdateFillColor,
        onUpdateStrokeColor: handleUpdateStrokeColor,
        onAlignElements: handleAlignElements,
        onReorderZ: handleReorderZ,
        onDeleteElement: handleDeleteElements,
        onAddTextBox: handleAddTextBox,
        onAddShape: handleAddShape,
        onTriggerImageUpload: () => imageInputRef.current?.click(),
        onAddTable: handleAddTable,
        onChangeAspectRatio: handleChangeAspectRatio,
        onApplyTheme: handleApplyTheme,
        onChangeSlideBackground: handleChangeSlideBackground,
        onChangeTransition: handleChangeTransition,
        onApplyTransitionToAll: handleApplyTransitionToAll,
        onStartPresenter: (idx) => setPresenterStartIndex(idx),
        onThemeChange: handleThemeChange,
        darkCanvas,
        onDarkCanvasChange: handleDarkCanvasChange,
      }),
    [
      activeSlideIndex,
      currentSlide?.background_color,
      currentSlide?.transition,
      darkCanvas,
      handleAddShape,
      handleAddSlide,
      handleAddTable,
      handleAddTextBox,
      handleAlignElements,
      handleApplyTheme,
      handleApplyTransitionToAll,
      handleChangeAspectRatio,
      handleChangeSlideBackground,
      handleChangeTransition,
      handleDarkCanvasChange,
      handleDeleteElements,
      handleDeleteSlide,
      handleDuplicateSlide,
      handleReorderZ,
      handleThemeChange,
      handleUpdateFillColor,
      handleUpdateStrokeColor,
      handleUpdateTextStyle,
      presentation.aspect_ratio,
      presentation.slides.length,
      presentation.theme_id,
      selectedElement,
      selectedElementIds.length,
      theme,
    ]
  );

  const backstageRecentItems = useMemo(
    () =>
      recentFiles.map((entry) => ({
        path: entry.path,
        name: entry.title,
        lastOpened: formatIsoTime(entry.opened_at),
      })),
    [recentFiles]
  );

  const dims = getSlideDimensions(presentation.aspect_ratio);

  return (
    <>
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: "none" }}
        onChange={handleImageFileSelected}
      />

      <AppShell
        appId="deck"
        appName="Veltro Deck"
        appShortLabel="D"
        accentColor="#C43E1C"
        documentTitle={documentTitle}
        isDirty={isDirty}
        theme={theme}
        darkCanvas={darkCanvas}
        onToggleTheme={() => handleThemeChange(getNextTheme(theme))}
        onSave={() => void handleSave()}
        onUndo={handleUndo}
        canUndo={past.length > 0}
        onRedo={handleRedo}
        canRedo={future.length > 0}
        onNewWindow={() => void openNewWindow()}
        tabs={ribbonTabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        ribbonCollapsed={ribbonCollapsed}
        onRibbonCollapsedChange={handleRibbonCollapsedChange}
        onFileClick={() => setBackstageOpen(true)}
        fileButtonLabel="Dosya"
        recovery={
          recoverySnapshot
            ? {
                visible: true,
                fileName: recoverySnapshot.title,
                savedAt: formatIsoTime(recoverySnapshot.updated_at),
                onRestore: handleRestoreRecovery,
                onDismiss: () => void handleDismissRecovery(),
              }
            : undefined
        }
        statusLeft={
          <>
            <span>
              Slayt {activeSlideIndex + 1} / {presentation.slides.length}
            </span>
            <span className="deck-status-badge">
              {presentation.aspect_ratio === "Ratio4x3" ? "4:3" : "16:9"}
            </span>
          </>
        }
        viewControls={[
          {
            id: "presenter",
            label: "Slayt Gösterisi",
            icon: <Play size={13} />,
            onClick: () => setPresenterStartIndex(activeSlideIndex),
          },
        ]}
        zoom={zoom}
        minZoom={40}
        maxZoom={200}
        zoomStep={10}
        onZoomChange={setZoom}
        backstage={
          <FileBackstage
            open={backstageOpen}
            onClose={() => setBackstageOpen(false)}
            appName="Veltro Deck"
            documentTitle={documentTitle}
            documentPath={currentPath ?? undefined}
            newLabel="Yeni Sunum"
            onNew={() => void handleNewPresentation()}
            onOpen={() => void handleOpenDialog()}
            onSave={() => void handleSave()}
            onSaveAs={() => void handleSaveAs()}
            onExportPdf={() => void handleExportPdf()}
            onPrint={handlePrint}
            defaultAppStatus={defaultAppStatus || undefined}
            onSetDefaultApp={() => {
              void registerFileAssociations().then((res) => {
                setDefaultAppStatus(
                  res.registered ? "Varsayılan olarak ayarlandı" : "Masaüstü modunda etkin"
                );
                showToast({
                  title: res.registered ? "Varsayılan Uygulama Güncellendi" : "Bilgi",
                  message: res.message,
                  variant: res.registered ? "success" : "info",
                });
              });
            }}
            extraActions={[
              {
                id: "new-window",
                label: "Yeni Pencere",
                icon: <AppWindow size={16} />,
                onClick: () => void openNewWindow(),
              },
            ]}
            recentFiles={backstageRecentItems}
            onOpenRecent={(item) => void handleOpenPath(item.path)}
            onRemoveRecent={(path) => {
              void removeRecentFile(path).then(setRecentFiles).catch(() => {});
            }}
            theme={theme}
            onThemeChange={handleThemeChange}
            darkCanvas={darkCanvas}
            onDarkCanvasChange={handleDarkCanvasChange}
            documentStats={[
              { label: "Slayt Sayısı", value: String(presentation.slides.length) },
              {
                label: "En Boy Oranı",
                value: presentation.aspect_ratio === "Ratio4x3" ? "4:3" : "16:9",
              },
              {
                label: "Tema",
                value: getThemePreset(presentation.theme_id).name,
              },
            ]}
          />
        }
      >
        <div className="deck-workspace">
          <SlideThumbnails
            slides={presentation.slides}
            aspectRatio={presentation.aspect_ratio}
            activeSlideIndex={activeSlideIndex}
            theme={theme}
            darkCanvas={darkCanvas}
            onSelectSlide={handleSelectSlideFromThumbs}
            onAddSlide={handleAddDefaultSlide}
            onDuplicateSlide={handleDuplicateSlide}
            onDeleteSlide={handleDeleteSlide}
            onReorderSlide={handleReorderSlide}
          />

          <div className="deck-main-column">
            {currentSlide ? (
              <SlideStage
                slide={currentSlide}
                aspectRatio={presentation.aspect_ratio}
                zoom={zoom}
                theme={theme}
                darkCanvas={darkCanvas}
                selectedElementIds={selectedElementIds}
                editingElementId={editingElementId}
                onSelectElements={setSelectedElementIds}
                onStartEditingElement={setEditingElementId}
                onCommitElementsPatch={handleCommitElementsPatch}
                onUpdateElementText={handleUpdateElementText}
                onUpdateTableCell={handleUpdateTableCell}
                onContextMenuRequest={handleContextMenuRequest}
              />
            ) : null}

            <SpeakerNotes
              notes={currentSlide?.notes ?? ""}
              collapsed={notesCollapsed}
              onToggleCollapse={() => setNotesCollapsed((c) => !c)}
              onChange={handleNotesChange}
            />
          </div>
        </div>
      </AppShell>

      {presenterStartIndex !== null ? (
        <PresenterOverlay
          slides={presentation.slides}
          aspectRatio={presentation.aspect_ratio}
          initialSlideIndex={presenterStartIndex}
          onExit={() => setPresenterStartIndex(null)}
        />
      ) : null}

      <ContextMenu
        open={contextMenu !== null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        hasSelection={selectedElementIds.length > 0}
        canPaste={clipboardElements.length > 0}
        onClose={() => setContextMenu(null)}
        onCut={handleCutElements}
        onCopy={handleCopyElements}
        onPaste={handlePasteElements}
        onDuplicate={handleDuplicateElements}
        onReorderZ={handleReorderZ}
        onDelete={handleDeleteElements}
      />

      {/* Print-only view: one slide per page */}
      <div className="deck-print-slides" aria-hidden="true">
        {presentation.slides.map((slide) => {
          const sorted = [...slide.elements].sort((a, b) => a.z_index - b.z_index);
          return (
            <div key={`print-${slide.id}`} className="deck-print-page">
              <div
                className="deck-print-canvas"
                style={{
                  width: dims.width,
                  height: dims.height,
                  backgroundColor: slide.background_color || "#FFFFFF",
                }}
              >
                {sorted.map((element) => (
                  <div
                    key={`print-${element.id}`}
                    className="deck-element-box deck-element-box--static"
                    style={{
                      left: element.x,
                      top: element.y,
                      width: element.width,
                      height: element.height,
                      transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
                      zIndex: element.z_index,
                    }}
                  >
                    <SlideElementRenderer element={element} />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <DeckWorkspace />
    </ToastProvider>
  );
}
