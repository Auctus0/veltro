import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@tiptap/react";
import {
  AppShell,
  FileBackstage,
  FindReplaceDialog,
  type FindReplaceMode,
  getNextTheme,
  type ThemeMode,
  ToastProvider,
  useShortcuts,
  useDarkCanvas,
  useTheme,
  useToast,
} from "@veltro/ui";
import { AppWindow, FileText, Ruler } from "lucide-react";
import {
  createWriteExtensions,
  refreshDarkCanvasColors,
  replaceAllSearchMatches,
  replaceCurrentSearchMatch,
  stepSearchMatch,
  updateEditorSearch,
} from "./editor/extensions.ts";
import { tiptapToWordDocument, wordDocumentToTiptap } from "./ir/converter.ts";
import { PageCanvas } from "./components/PageCanvas.tsx";
import { buildWriteRibbonTabs } from "./components/WriteRibbon.tsx";
import { MarginModal } from "./components/MarginModal.tsx";
import { HeaderFooterModal } from "./components/HeaderFooterModal.tsx";
import { LinkModal } from "./components/LinkModal.tsx";
import { WriteContextMenu, type ContextMenuState } from "./components/WriteContextMenu.tsx";
import {
  checkRecovery,
  clearRecovery,
  exportPdf,
  getInitialFile,
  getRecentFiles,
  getSettings,
  isTauriRuntime,
  newDocument,
  openDocx,
  openNewWindow,
  pickExportPdfPath,
  pickOpenDocxPath,
  pickSaveDocxPath,
  registerFileAssociations,
  removeRecentFile,
  saveDocx,
  saveRecovery,
  saveSettings,
} from "./tauri/commands.ts";
import {
  createDefaultPageSetup,
  createDefaultWordDocument,
  type MarginPresetId,
  type Orientation,
  type PageSetup,
  type PageSize,
  type RecentFileEntry,
  type RecoverySnapshot,
  type WordDocument,
} from "./types/document.ts";

function makeDocId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `write-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function fileNameFromPath(path: string | null): string {
  if (!path) return "Adsız Belge";
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || "Adsız Belge";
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

function WriteWorkspace() {
  const { theme, setTheme } = useTheme("light", "veltro-write-theme");
  const { darkCanvas, setDarkCanvas } = useDarkCanvas();
  const { showToast } = useToast();

  const [docId, setDocId] = useState<string>(() => makeDocId());
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [documentTitle, setDocumentTitle] = useState<string>("Adsız Belge");
  const [isDirty, setIsDirty] = useState<boolean>(false);

  const [pageSetup, setPageSetup] = useState<PageSetup>(() => createDefaultPageSetup());
  const [headerText, setHeaderText] = useState<string>("");
  const [footerText, setFooterText] = useState<string>("");
  const [showPageNumbers, setShowPageNumbers] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<string>("giris");
  const [ribbonCollapsed, setRibbonCollapsed] = useState<boolean>(false);
  const [autosaveSecs, setAutosaveSecs] = useState<number>(30);
  const [backstageOpen, setBackstageOpen] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(100);
  const [showRuler, setShowRuler] = useState<boolean>(true);

  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);
  const [recoverySnapshot, setRecoverySnapshot] = useState<RecoverySnapshot | null>(null);
  const [defaultAppStatus, setDefaultAppStatus] = useState<string>("");

  const [marginModalOpen, setMarginModalOpen] = useState<boolean>(false);
  const [hfModalOpen, setHfModalOpen] = useState<boolean>(false);

  const [findOpen, setFindOpen] = useState<boolean>(false);
  const [findMode, setFindMode] = useState<FindReplaceMode>("find");
  const [findQuery, setFindQuery] = useState<string>("");
  const [replaceText, setReplaceText] = useState<string>("");
  const [matchCase, setMatchCase] = useState<boolean>(false);
  const [matchInfo, setMatchInfo] = useState<string>("");

  const [, setEditorTick] = useState<number>(0);
  const [wordCount, setWordCount] = useState<number>(0);
  const [charCount, setCharCount] = useState<number>(0);
  const [pageCount, setPageCount] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);

  const [linkModalOpen, setLinkModalOpen] = useState<boolean>(false);
  const [linkModalState, setLinkModalState] = useState<{
    text: string;
    url: string;
    hasExisting: boolean;
    initialSelectionText: string;
  }>({ text: "", url: "", hasExisting: false, initialSelectionText: "" });

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const suppressDirtyRef = useRef<boolean>(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const wordCountTimerRef = useRef<number | null>(null);

  const computeWordStats = useCallback((ed: { state: { doc: { textBetween: (from: number, to: number, bs: string, ls: string) => string; content: { size: number } } } }) => {
    const plain = ed.state.doc.textBetween(0, ed.state.doc.content.size, " ", " ");
    const trimmed = plain.trim();
    setWordCount(trimmed ? trimmed.split(/\s+/).length : 0);
    setCharCount(plain.replace(/\s+/g, " ").trim().length);
  }, []);

  useEffect(() => {
    return () => {
      if (wordCountTimerRef.current !== null) {
        window.clearTimeout(wordCountTimerRef.current);
      }
    };
  }, []);

  const extensions = useMemo(() => createWriteExtensions(), []);

  const editor = useEditor({
    extensions,
    content: wordDocumentToTiptap(createDefaultWordDocument()),
    onUpdate: ({ editor: ed }) => {
      if (wordCountTimerRef.current !== null) {
        window.clearTimeout(wordCountTimerRef.current);
      }
      wordCountTimerRef.current = window.setTimeout(() => {
        wordCountTimerRef.current = null;
        computeWordStats(ed);
      }, 120);
      setEditorTick((t) => t + 1);
      if (!suppressDirtyRef.current) {
        setIsDirty(true);
      }
    },
    onSelectionUpdate: () => {
      setEditorTick((t) => t + 1);
    },
  });

  useEffect(() => {
    if (editor) {
      refreshDarkCanvasColors(editor);
    }
  }, [editor, theme, darkCanvas]);

  const buildCurrentWordDocument = useCallback((): WordDocument => {
    const json = editor?.getJSON() ?? wordDocumentToTiptap(createDefaultWordDocument());
    return tiptapToWordDocument(json, {
      page_setup: pageSetup,
      header_text: headerText,
      footer_text: footerText,
      show_page_numbers: showPageNumbers,
    });
  }, [editor, pageSetup, headerText, footerText, showPageNumbers]);

  const applyWordDocument = useCallback(
    (doc: WordDocument, filePath: string | null, titleOverride?: string) => {
      setPageSetup(doc.page_setup);
      setHeaderText(doc.header_text);
      setFooterText(doc.footer_text);
      setShowPageNumbers(doc.show_page_numbers);
      setCurrentPath(filePath);
      setDocumentTitle(titleOverride ?? fileNameFromPath(filePath));

      if (editor) {
        suppressDirtyRef.current = true;
        editor.commands.setContent(wordDocumentToTiptap(doc));
        if (wordCountTimerRef.current !== null) {
          window.clearTimeout(wordCountTimerRef.current);
          wordCountTimerRef.current = null;
        }
        computeWordStats(editor);
        suppressDirtyRef.current = false;
      }
      setIsDirty(false);
    },
    [computeWordStats, editor]
  );

  const refreshRecentFiles = useCallback(async () => {
    try {
      const items = await getRecentFiles();
      setRecentFiles(items);
    } catch {
      // Yoksay
    }
  }, []);

  const handleOpenPath = useCallback(
    async (path: string) => {
      try {
        const doc = await openDocx(path);
        setDocId(makeDocId());
        applyWordDocument(doc, path);
        await refreshRecentFiles();
        showToast({ title: "Belge açıldı", message: fileNameFromPath(path), variant: "success" });
      } catch (err) {
        showToast({
          title: "Belge açılamadı",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        });
      }
    },
    [applyWordDocument, refreshRecentFiles, showToast]
  );

  // Initial load: settings, recents, recovery, CLI .docx file association
  useEffect(() => {
    if (!editor) return;
    let active = true;

    (async () => {
      try {
        const settings = await getSettings();
        if (!active) return;
        setTheme(settings.theme);
        if (typeof settings.dark_canvas === "boolean") {
          setDarkCanvas(settings.dark_canvas);
        }
        setRibbonCollapsed(settings.ribbon_collapsed);
        if (settings.autosave_interval_secs >= 10) {
          setAutosaveSecs(settings.autosave_interval_secs);
        }
      } catch {
        // Varsayılan ayarları kullan
      }

      await refreshRecentFiles();

      try {
        const initialPath = await getInitialFile();
        if (active && initialPath) {
          await handleOpenPath(initialPath);
          return;
        }
      } catch {
        // Başlangıç dosyasını yoksay
      }

      try {
        const snapshots = await checkRecovery();
        if (active && snapshots.length > 0) {
          setRecoverySnapshot(snapshots[0]);
        }
      } catch {
        // Kurtarma kontrolünü yoksay
      }
    })();

    return () => {
      active = false;
    };
  }, [editor, handleOpenPath, refreshRecentFiles, setDarkCanvas, setTheme]);

  // Auto-recovery timer (every 30s by default when dirty)
  useEffect(() => {
    if (!isDirty) return;
    const interval = window.setInterval(() => {
      const doc = buildCurrentWordDocument();
      void saveRecovery(docId, documentTitle, currentPath, doc).catch(() => {});
    }, autosaveSecs * 1000);
    return () => window.clearInterval(interval);
  }, [autosaveSecs, buildCurrentWordDocument, currentPath, docId, documentTitle, isDirty]);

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

  const handleNewDocument = useCallback(async () => {
    try {
      const doc = await newDocument();
      await clearRecovery(docId).catch(() => {});
      setDocId(makeDocId());
      applyWordDocument(doc, null, "Adsız Belge");
      showToast({ title: "Yeni belge oluşturuldu", variant: "info" });
    } catch (err) {
      showToast({
        title: "Yeni belge oluşturulamadı",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [applyWordDocument, docId, showToast]);

  const handleOpenDialog = useCallback(async () => {
    if (!isTauriRuntime()) {
      showToast({
        title: "Masaüstü özelliği",
        message: "Tarayıcı önizleme modunda .docx açma işlemi masaüstü uygulamasında çalışır.",
        variant: "info",
      });
      return;
    }
    const picked = await pickOpenDocxPath();
    if (picked) {
      await handleOpenPath(picked);
    }
  }, [handleOpenPath, showToast]);

  const handleSaveAs = useCallback(async () => {
    const defaultName = currentPath ?? `${documentTitle.replace(/\.docx$/i, "")}.docx`;
    const picked = await pickSaveDocxPath(defaultName);
    if (!picked) return;
    try {
      const doc = buildCurrentWordDocument();
      await saveDocx(picked, doc);
      setCurrentPath(picked);
      setDocumentTitle(fileNameFromPath(picked));
      setIsDirty(false);
      await clearRecovery(docId).catch(() => {});
      await refreshRecentFiles();
      showToast({ title: "Belge kaydedildi", message: fileNameFromPath(picked), variant: "success" });
    } catch (err) {
      showToast({
        title: "Kaydetme hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [buildCurrentWordDocument, currentPath, docId, documentTitle, refreshRecentFiles, showToast]);

  const handleSave = useCallback(async () => {
    if (!currentPath) {
      await handleSaveAs();
      return;
    }
    try {
      const doc = buildCurrentWordDocument();
      await saveDocx(currentPath, doc);
      setIsDirty(false);
      await clearRecovery(docId).catch(() => {});
      await refreshRecentFiles();
      showToast({
        title: "Belge kaydedildi",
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
  }, [buildCurrentWordDocument, currentPath, docId, handleSaveAs, refreshRecentFiles, showToast]);

  const handleExportPdf = useCallback(async () => {
    const baseName = documentTitle.replace(/\.docx$/i, "");
    const picked = await pickExportPdfPath(`${baseName}.pdf`);
    if (!picked) return;
    try {
      const doc = buildCurrentWordDocument();
      await exportPdf(picked, doc);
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
  }, [buildCurrentWordDocument, documentTitle, showToast]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  const handleRestoreRecovery = useCallback(async () => {
    if (!recoverySnapshot) return;
    applyWordDocument(
      recoverySnapshot.payload,
      recoverySnapshot.original_path,
      recoverySnapshot.title || "Kurtarılan Belge"
    );
    setDocId(recoverySnapshot.doc_id);
    setIsDirty(true);
    setRecoverySnapshot(null);
    showToast({ title: "Kurtarma belgesi geri yüklendi", variant: "success" });
  }, [applyWordDocument, recoverySnapshot, showToast]);

  const handleDismissRecovery = useCallback(async () => {
    if (!recoverySnapshot) return;
    const id = recoverySnapshot.doc_id;
    setRecoverySnapshot(null);
    await clearRecovery(id).catch(() => {});
  }, [recoverySnapshot]);

  // Clipboard actions
  const handleCopy = useCallback(async () => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    const text = editor.state.doc.textBetween(from, to, "\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      document.execCommand("copy");
    }
  }, [editor]);

  const handleCut = useCallback(async () => {
    if (!editor) return;
    await handleCopy();
    editor.chain().focus().deleteSelection().run();
  }, [editor, handleCopy]);

  const handlePaste = useCallback(async () => {
    if (!editor) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        editor.chain().focus().insertContent(text).run();
      }
    } catch {
      showToast({
        title: "Pano erişimi engellendi",
        message: "Yapıştırmak için Ctrl+V kısayolunu kullanabilirsiniz.",
        variant: "info",
      });
    }
  }, [editor, showToast]);

  // Insert Blank Page + smooth scroll to the new page
  const handleInsertBlankPage = useCallback(() => {
    if (!editor) return;
    editor.chain().focus().insertBlankPage().run();
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const viewport = viewportRef.current;
        if (!viewport || !editor.view.dom.isConnected) return;
        try {
          const coords = editor.view.coordsAtPos(editor.state.selection.head);
          const vpRect = viewport.getBoundingClientRect();
          const targetTop = viewport.scrollTop + (coords.top - vpRect.top) - 140;
          viewport.scrollTo({
            top: Math.max(0, targetTop),
            behavior: "smooth",
          });
          editor.commands.focus();
        } catch {
          // Ignore transient coord lookup errors
        }
      });
    });
  }, [editor]);

  // Hyperlink modal handlers
  const handleOpenLinkModal = useCallback(() => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, " ");
    const existingHref = String(editor.getAttributes("link").href ?? "");
    const hasExisting = editor.isActive("link");
    setLinkModalState({
      text: selectedText,
      url: existingHref,
      hasExisting,
      initialSelectionText: selectedText,
    });
    setLinkModalOpen(true);
  }, [editor]);

  const handleApplyLink = useCallback(
    (text: string, url: string) => {
      if (!editor) return;
      const { empty } = editor.state.selection;
      if (!empty) {
        if (text === linkModalState.initialSelectionText) {
          editor.chain().focus().setLink({ href: url }).run();
        } else {
          editor
            .chain()
            .focus()
            .insertContent({
              type: "text",
              text,
              marks: [{ type: "link", attrs: { href: url, target: "_blank", rel: "noopener noreferrer" } }],
            })
            .run();
        }
        return;
      }

      if (editor.isActive("link")) {
        editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
        return;
      }

      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text,
          marks: [{ type: "link", attrs: { href: url, target: "_blank", rel: "noopener noreferrer" } }],
        })
        .run();
    },
    [editor, linkModalState.initialSelectionText]
  );

  const handleRemoveLink = useCallback(() => {
    if (!editor) return;
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
  }, [editor]);

  // Image upload
  const handleInsertImageClick = useCallback(() => {
    imageInputRef.current?.click();
  }, []);

  const handleImageFileSelected = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || !editor) return;

      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : "";
        if (!dataUrl) return;
        const probe = new window.Image();
        probe.onload = () => {
          const maxWidth = 480;
          const naturalW = probe.naturalWidth || 320;
          const naturalH = probe.naturalHeight || 200;
          const ratio = naturalW > maxWidth ? maxWidth / naturalW : 1;
          editor
            .chain()
            .focus()
            .setImage({
              src: dataUrl,
              alt: file.name,
              width: Math.round(naturalW * ratio),
              height: Math.round(naturalH * ratio),
            })
            .run();
        };
        probe.src = dataUrl;
      };
      reader.readAsDataURL(file);
    },
    [editor]
  );

  // Find & Replace
  const formatMatchInfo = useCallback((idx: number, total: number) => {
    if (total === 0) return "Eşleşme yok";
    return `${idx + 1} / ${total}`;
  }, []);

  useEffect(() => {
    if (!editor) return;
    if (!findOpen) {
      updateEditorSearch(editor, "", false, -1);
      setMatchInfo("");
      return;
    }
    const state = updateEditorSearch(editor, findQuery, matchCase);
    setMatchInfo(findQuery ? formatMatchInfo(state.activeIndex, state.matches.length) : "");
  }, [editor, findOpen, findQuery, matchCase, formatMatchInfo]);

  const handleFindNext = useCallback(
    (query: string, useCase: boolean) => {
      if (!editor) return;
      const state = stepSearchMatch(editor, query, useCase, 1);
      setMatchInfo(formatMatchInfo(state.activeIndex, state.matches.length));
    },
    [editor, formatMatchInfo]
  );

  const handleFindPrev = useCallback(
    (query: string, useCase: boolean) => {
      if (!editor) return;
      const state = stepSearchMatch(editor, query, useCase, -1);
      setMatchInfo(formatMatchInfo(state.activeIndex, state.matches.length));
    },
    [editor, formatMatchInfo]
  );

  const handleReplace = useCallback(
    (query: string, nextText: string, useCase: boolean) => {
      if (!editor) return;
      const state = replaceCurrentSearchMatch(editor, query, nextText, useCase);
      setMatchInfo(formatMatchInfo(state.activeIndex, state.matches.length));
    },
    [editor, formatMatchInfo]
  );

  const handleReplaceAll = useCallback(
    (query: string, nextText: string, useCase: boolean) => {
      if (!editor) return;
      const count = replaceAllSearchMatches(editor, query, nextText, useCase);
      setMatchInfo(count > 0 ? `${count} değişiklik yapıldı` : "Eşleşme yok");
      showToast({
        title: "Tümünü Değiştir",
        message: `${count} eşleşme değiştirildi.`,
        variant: "info",
      });
    },
    [editor, showToast]
  );

  // Page Setup handlers
  const handlePageSizeChange = useCallback((size: PageSize) => {
    setPageSetup((prev) => ({ ...prev, size }));
    setIsDirty(true);
  }, []);

  const handleOrientationChange = useCallback((orientation: Orientation) => {
    setPageSetup((prev) => ({ ...prev, orientation }));
    setIsDirty(true);
  }, []);

  const handleMarginPreset = useCallback((preset: MarginPresetId) => {
    if (preset === "custom") {
      setMarginModalOpen(true);
      return;
    }
    const mm = preset === "narrow" ? 12.7 : preset === "wide" ? 38.1 : 25.4;
    setPageSetup((prev) => ({
      ...prev,
      margin_top_mm: mm,
      margin_bottom_mm: mm,
      margin_left_mm: mm,
      margin_right_mm: mm,
    }));
    setIsDirty(true);
  }, []);

  // Global keyboard shortcuts
  useShortcuts([
    {
      key: "s",
      mod: true,
      allowInInputs: true,
      handler: () => void handleSave(),
    },
    {
      key: "s",
      mod: true,
      shift: true,
      allowInInputs: true,
      handler: () => void handleSaveAs(),
    },
    {
      key: "o",
      mod: true,
      allowInInputs: true,
      handler: () => void handleOpenDialog(),
    },
    {
      key: "n",
      mod: true,
      allowInInputs: true,
      handler: () => void handleNewDocument(),
    },
    {
      key: "p",
      mod: true,
      allowInInputs: true,
      handler: () => handlePrint(),
    },
    {
      key: "f",
      mod: true,
      allowInInputs: true,
      handler: () => {
        setFindMode("find");
        setFindOpen(true);
      },
    },
    {
      key: "h",
      mod: true,
      allowInInputs: true,
      handler: () => {
        setFindMode("replace");
        setFindOpen(true);
      },
    },
    {
      key: "k",
      mod: true,
      allowInInputs: true,
      handler: () => handleOpenLinkModal(),
    },
    {
      key: "z",
      mod: true,
      allowInInputs: false,
      handler: () => editor?.chain().focus().undo().run(),
    },
    {
      key: "y",
      mod: true,
      allowInInputs: false,
      handler: () => editor?.chain().focus().redo().run(),
    },
  ]);

  const ribbonTabs = buildWriteRibbonTabs({
    editor,
    pageSetup,
    showPageNumbers,
    showRuler,
    zoom,
    theme,
    onCut: () => void handleCut(),
    onCopy: () => void handleCopy(),
    onPaste: () => void handlePaste(),
    onOpenFindReplace: () => {
      setFindMode("replace");
      setFindOpen(true);
    },
    onInsertImage: handleInsertImageClick,
    onInsertBlankPage: handleInsertBlankPage,
    onOpenLinkModal: handleOpenLinkModal,
    onOpenHeaderFooterModal: () => setHfModalOpen(true),
    onTogglePageNumbers: () => {
      setShowPageNumbers((prev) => !prev);
      setIsDirty(true);
    },
    onPageSizeChange: handlePageSizeChange,
    onOrientationChange: handleOrientationChange,
    onMarginPreset: handleMarginPreset,
    onZoomChange: setZoom,
    onToggleRuler: () => setShowRuler((prev) => !prev),
    onThemeChange: handleThemeChange,
    darkCanvas,
    onDarkCanvasChange: handleDarkCanvasChange,
  });

  const orientationLabel = pageSetup.orientation === "Portrait" ? "Dikey" : "Yatay";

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
        appId="write"
        appName="Veltro Write"
        accentColor="#185ABD"
        documentTitle={documentTitle}
        isDirty={isDirty}
        theme={theme}
        darkCanvas={darkCanvas}
        onToggleTheme={() => handleThemeChange(getNextTheme(theme))}
        onSave={() => void handleSave()}
        onUndo={() => editor?.chain().focus().undo().run()}
        canUndo={Boolean(editor?.can().undo())}
        onRedo={() => editor?.chain().focus().redo().run()}
        canRedo={Boolean(editor?.can().redo())}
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
                message: "Kaydedilmemiş bir kurtarma belgesi bulundu",
                onRestore: () => void handleRestoreRecovery(),
                onDismiss: () => void handleDismissRecovery(),
              }
            : undefined
        }
        statusLeft={
          <>
            <span>
              Sayfa {currentPage} / {pageCount}
            </span>
            <span>•</span>
            <span>{wordCount} kelime</span>
            <span>•</span>
            <span>{charCount} karakter</span>
            <span>•</span>
            <span>
              {pageSetup.size} {orientationLabel}
            </span>
          </>
        }
        viewControls={[
          {
            id: "ruler",
            label: "Cetvel",
            icon: <Ruler size={12} strokeWidth={1.5} />,
            active: showRuler,
            onClick: () => setShowRuler((prev) => !prev),
          },
          {
            id: "print-layout",
            label: "Yazdırma Düzeni",
            icon: <FileText size={12} strokeWidth={1.5} />,
            active: true,
            onClick: () => setZoom(100),
          },
        ]}
        zoom={zoom}
        minZoom={50}
        maxZoom={200}
        zoomStep={10}
        onZoomChange={setZoom}
        backstage={
          <FileBackstage
            open={backstageOpen}
            onClose={() => setBackstageOpen(false)}
            appName="Veltro Write"
            documentTitle={documentTitle}
            documentPath={currentPath ?? undefined}
            newLabel="Yeni Belge"
            onNew={() => void handleNewDocument()}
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
                icon: <AppWindow size={15} strokeWidth={1.5} />,
                onClick: () => void openNewWindow(),
              },
            ]}
            recentFiles={recentFiles.map((entry) => ({
              path: entry.path,
              name: entry.title,
              lastOpened: formatIsoTime(entry.opened_at),
            }))}
            onOpenRecent={(item) => void handleOpenPath(item.path)}
            onRemoveRecent={(path) => {
              void removeRecentFile(path)
                .then(setRecentFiles)
                .catch(() => {});
            }}
            theme={theme}
            onThemeChange={handleThemeChange}
            darkCanvas={darkCanvas}
            onDarkCanvasChange={handleDarkCanvasChange}
            documentStats={[
              { label: "Sayfa", value: `Sayfa ${currentPage} / ${pageCount}` },
              { label: "Kelime", value: String(wordCount) },
              { label: "Karakter", value: String(charCount) },
              { label: "Sayfa Düzeni", value: `${pageSetup.size} (${orientationLabel})` },
            ]}
          />
        }
      >
        <PageCanvas
          editor={editor}
          pageSetup={pageSetup}
          headerText={headerText}
          footerText={footerText}
          showPageNumbers={showPageNumbers}
          onHeaderTextChange={(val) => {
            setHeaderText(val);
            setIsDirty(true);
          }}
          onFooterTextChange={(val) => {
            setFooterText(val);
            setIsDirty(true);
          }}
          zoom={zoom}
          showRuler={showRuler}
          onPaginationChange={({ pageCount: nextCount, currentPage: nextCurr }) => {
            setPageCount(nextCount);
            setCurrentPage(nextCurr);
          }}
          onContextMenuOpen={setContextMenu}
          viewportRef={viewportRef}
        />
      </AppShell>

      <FindReplaceDialog
        open={findOpen}
        onClose={() => setFindOpen(false)}
        initialMode={findMode}
        query={findQuery}
        onQueryChange={setFindQuery}
        replaceText={replaceText}
        onReplaceTextChange={setReplaceText}
        matchCase={matchCase}
        onMatchCaseChange={setMatchCase}
        matchInfo={matchInfo}
        onFindNext={handleFindNext}
        onFindPrev={handleFindPrev}
        onReplace={handleReplace}
        onReplaceAll={handleReplaceAll}
      />

      <MarginModal
        open={marginModalOpen}
        pageSetup={pageSetup}
        onClose={() => setMarginModalOpen(false)}
        onApply={(margins) => {
          setPageSetup((prev) => ({ ...prev, ...margins }));
          setIsDirty(true);
        }}
      />

      <HeaderFooterModal
        open={hfModalOpen}
        headerText={headerText}
        footerText={footerText}
        showPageNumbers={showPageNumbers}
        onClose={() => setHfModalOpen(false)}
        onApply={(next) => {
          setHeaderText(next.header_text);
          setFooterText(next.footer_text);
          setShowPageNumbers(next.show_page_numbers);
          setIsDirty(true);
        }}
      />

      <LinkModal
        open={linkModalOpen}
        initialText={linkModalState.text}
        initialUrl={linkModalState.url}
        hasExistingLink={linkModalState.hasExisting}
        onClose={() => setLinkModalOpen(false)}
        onApply={handleApplyLink}
        onRemove={handleRemoveLink}
      />

      <WriteContextMenu
        editor={editor}
        position={contextMenu}
        onClose={() => setContextMenu(null)}
        onCut={() => void handleCut()}
        onCopy={() => void handleCopy()}
        onPaste={() => void handlePaste()}
        onOpenLinkModal={handleOpenLinkModal}
      />
    </>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <WriteWorkspace />
    </ToastProvider>
  );
}
