import { useState } from "react";
import type { Editor } from "@tiptap/react";
import {
  ColorPicker,
  FontPicker,
  FontSizePicker,
  isDarkTheme,
  mapHighlightForDarkCanvas,
  mapTextForDarkCanvas,
  RibbonButton,
  RibbonDropdown,
  RibbonGroup,
  type RibbonDropdownItem,
  type RibbonTab,
  type ThemeMode,
} from "@veltro/ui";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Clipboard,
  Columns2,
  Contrast,
  Copy,
  File,
  FilePlus2,
  Heading,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Layers,
  Link as LinkIcon,
  List,
  ListOrdered,
  Minus,
  Moon,
  MoonStar,
  MoveVertical,
  PanelBottom,
  PanelTop,
  Quote,
  RectangleHorizontal,
  RectangleVertical,
  RemoveFormatting,
  Rows2,
  Ruler as RulerIcon,
  Scissors,
  Search,
  SeparatorHorizontal,
  Strikethrough,
  Subscript,
  Sun,
  Superscript,
  Table as TableIcon,
  Trash2,
  Underline,
  ZoomIn,
  ZoomOut,
  Hash,
} from "lucide-react";
import type { MarginPresetId, Orientation, PageSetup, PageSize } from "../types/document.ts";

interface WriteRibbonProps {
  editor: Editor | null;
  pageSetup: PageSetup;
  showPageNumbers: boolean;
  showRuler: boolean;
  zoom: number;
  theme: ThemeMode;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onOpenFindReplace: () => void;
  onInsertImage: () => void;
  onInsertBlankPage: () => void;
  onOpenLinkModal: () => void;
  onOpenHeaderFooterModal: () => void;
  onTogglePageNumbers: () => void;
  onPageSizeChange: (size: PageSize) => void;
  onOrientationChange: (orientation: Orientation) => void;
  onMarginPreset: (preset: MarginPresetId) => void;
  onZoomChange: (zoom: number) => void;
  onToggleRuler: () => void;
  onThemeChange: (theme: ThemeMode) => void;
  darkCanvas: boolean;
  onDarkCanvasChange: (enabled: boolean) => void;
}

const LINE_SPACINGS = [1.0, 1.15, 1.5, 2.0] as const;

const MARGIN_PRESETS: Array<{ id: Exclude<MarginPresetId, "custom">; label: string; mm: number }> = [
  { id: "normal", label: "Normal (25,4 mm)", mm: 25.4 },
  { id: "narrow", label: "Dar (12,7 mm)", mm: 12.7 },
  { id: "wide", label: "Geniş (38,1 mm)", mm: 38.1 },
];

function detectMarginPreset(setup: PageSetup): MarginPresetId {
  const { margin_top_mm: t, margin_bottom_mm: b, margin_left_mm: l, margin_right_mm: r } = setup;
  const approx = (val: number, target: number) => Math.abs(val - target) < 0.25;
  for (const preset of MARGIN_PRESETS) {
    if (approx(t, preset.mm) && approx(b, preset.mm) && approx(l, preset.mm) && approx(r, preset.mm)) {
      return preset.id;
    }
  }
  return "custom";
}

function parsePtValue(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 11;
}

export function buildWriteRibbonTabs({
  editor,
  pageSetup,
  showPageNumbers,
  showRuler,
  zoom,
  theme,
  onCut,
  onCopy,
  onPaste,
  onOpenFindReplace,
  onInsertImage,
  onInsertBlankPage,
  onOpenLinkModal,
  onOpenHeaderFooterModal,
  onTogglePageNumbers,
  onPageSizeChange,
  onOrientationChange,
  onMarginPreset,
  onZoomChange,
  onToggleRuler,
  onThemeChange,
  darkCanvas,
  onDarkCanvasChange,
}: WriteRibbonProps): RibbonTab[] {
  const textStyleAttrs = editor?.getAttributes("textStyle") ?? {};
  const highlightAttrs = editor?.getAttributes("highlight") ?? {};
  const currentFont =
    typeof textStyleAttrs.fontFamily === "string" && textStyleAttrs.fontFamily
      ? textStyleAttrs.fontFamily
      : "Segoe UI";
  const currentSize = parsePtValue(textStyleAttrs.fontSize);
  const rawColor = typeof textStyleAttrs.color === "string" ? textStyleAttrs.color : null;
  const isDarkCanvas = isDarkTheme(theme) && darkCanvas;
  const darkSurfaceBg = theme === "cam-dark" ? "#1C1E24" : "#252525";
  const indicatorColor = isDarkCanvas
    ? mapTextForDarkCanvas(rawColor, darkSurfaceBg)
    : (rawColor ?? "#242424");
  const currentHighlight = typeof highlightAttrs.color === "string" ? highlightAttrs.color : null;
  const indicatorHighlight = isDarkCanvas
    ? mapHighlightForDarkCanvas(currentHighlight || "#FFF1A8", darkSurfaceBg)
    : (currentHighlight || "#FFF1A8");

  const activeHeading = ([1, 2, 3, 4, 5, 6] as const).find((level) =>
    editor?.isActive("heading", { level })
  );
  const activeStyleLabel = activeHeading ? `Başlık ${activeHeading}` : "Normal";

  const currentLineSpacing = Number(
    (activeHeading
      ? editor?.getAttributes("heading").lineSpacing
      : editor?.getAttributes("paragraph").lineSpacing) ?? 1.15
  );

  const inTable = Boolean(editor?.isActive("table"));

  const styleItems: RibbonDropdownItem[] = [
    {
      id: "normal",
      label: "Normal",
      selected: !activeHeading,
      onSelect: () => editor?.chain().focus().setParagraph().run(),
    },
    ...([1, 2, 3, 4, 5, 6] as const).map((level) => ({
      id: `h${level}`,
      label: `Başlık ${level}`,
      selected: activeHeading === level,
      onSelect: () => editor?.chain().focus().setHeading({ level }).run(),
    })),
  ];

  const lineSpacingItems: RibbonDropdownItem[] = LINE_SPACINGS.map((spacing) => ({
    id: `ls-${spacing}`,
    label: spacing.toFixed(spacing === 1.15 ? 2 : 1).replace(".", ","),
    selected: Math.abs(currentLineSpacing - spacing) < 0.05,
    onSelect: () => editor?.chain().focus().setLineSpacing(spacing).run(),
  }));

  const currentMarginPreset = detectMarginPreset(pageSetup);
  const marginItems: RibbonDropdownItem[] = [
    ...MARGIN_PRESETS.map((preset) => ({
      id: preset.id,
      label: preset.label,
      selected: currentMarginPreset === preset.id,
      onSelect: () => onMarginPreset(preset.id),
    })),
    {
      id: "custom",
      label: "Özel Kenar Boşlukları...",
      dividerBefore: true,
      selected: currentMarginPreset === "custom",
      onSelect: () => onMarginPreset("custom"),
    },
  ];

  return [
    {
      id: "giris",
      label: "Giriş",
      content: (
        <>
          <RibbonGroup label="Pano">
            <RibbonButton
              size="lg"
              icon={<Clipboard size={16} strokeWidth={1.5} />}
              label="Yapıştır"
              shortcut="Ctrl+V"
              onClick={onPaste}
            />
            <div className="write-ribbon-col">
              <RibbonButton
                size="sm"
                icon={<Scissors size={14} strokeWidth={1.5} />}
                label="Kes"
                shortcut="Ctrl+X"
                onClick={onCut}
              />
              <RibbonButton
                size="sm"
                icon={<Copy size={14} strokeWidth={1.5} />}
                label="Kopyala"
                shortcut="Ctrl+C"
                onClick={onCopy}
              />
            </div>
          </RibbonGroup>

          <RibbonGroup label="Yazı Tipi">
            <div className="write-ribbon-stack">
              <div className="write-ribbon-row">
                <FontPicker
                  value={currentFont}
                  disabled={!editor}
                  onChange={(font) => editor?.chain().focus().setFontFamily(font).run()}
                />
                <FontSizePicker
                  value={currentSize}
                  disabled={!editor}
                  onChange={(size) => editor?.chain().focus().setFontSize(`${size}pt`).run()}
                />
              </div>
              <div className="write-ribbon-row">
                <RibbonButton
                  size="icon"
                  icon={<Bold size={14} strokeWidth={1.5} />}
                  ariaLabel="Kalın"
                  tooltip="Kalın"
                  shortcut="Ctrl+B"
                  active={Boolean(editor?.isActive("bold"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleBold().run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<Italic size={14} strokeWidth={1.5} />}
                  ariaLabel="İtalik"
                  tooltip="İtalik"
                  shortcut="Ctrl+I"
                  active={Boolean(editor?.isActive("italic"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleItalic().run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<Underline size={14} strokeWidth={1.5} />}
                  ariaLabel="Altı Çizili"
                  tooltip="Altı Çizili"
                  shortcut="Ctrl+U"
                  active={Boolean(editor?.isActive("underline"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleUnderline().run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<Strikethrough size={14} strokeWidth={1.5} />}
                  ariaLabel="Üstü Çizili"
                  tooltip="Üstü Çizili"
                  active={Boolean(editor?.isActive("strike"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleStrike().run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<Superscript size={14} strokeWidth={1.5} />}
                  ariaLabel="Üst Simge"
                  tooltip="Üst Simge (x²)"
                  shortcut="Ctrl+."
                  active={Boolean(editor?.isActive("superscript"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleSuperscript().run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<Subscript size={14} strokeWidth={1.5} />}
                  ariaLabel="Alt Simge"
                  tooltip="Alt Simge (x₂)"
                  shortcut="Ctrl+,"
                  active={Boolean(editor?.isActive("subscript"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleSubscript().run()}
                />
                <RibbonDropdown
                  size="icon"
                  icon={
                    <span className="write-color-btn-icon">
                      <span className="write-color-letter">A</span>
                      <span
                        className="write-color-bar"
                        style={{ backgroundColor: indicatorColor }}
                      />
                    </span>
                  }
                  ariaLabel="Metin Rengi"
                  tooltip="Metin Rengi"
                  disabled={!editor}
                >
                  {(close) => (
                    <ColorPicker
                      value={rawColor}
                      noColorLabel="Otomatik"
                      darkCanvasNotice={isDarkCanvas}
                      onChange={(color) => {
                        if (color) {
                          editor?.chain().focus().setColor(color).run();
                        } else {
                          editor?.chain().focus().unsetColor().run();
                        }
                        close();
                      }}
                    />
                  )}
                </RibbonDropdown>
                <RibbonDropdown
                  size="icon"
                  icon={
                    <span className="write-color-btn-icon">
                      <Highlighter size={14} strokeWidth={1.5} />
                      <span
                        className="write-color-bar"
                        style={{ backgroundColor: indicatorHighlight }}
                      />
                    </span>
                  }
                  ariaLabel="Vurgu Rengi"
                  tooltip="Metin Vurgu Rengi"
                  disabled={!editor}
                >
                  {(close) => (
                    <ColorPicker
                      value={currentHighlight}
                      noColorLabel="Vurgu Yok"
                      darkCanvasNotice={isDarkCanvas}
                      onChange={(color) => {
                        if (color) {
                          editor?.chain().focus().setHighlight({ color }).run();
                        } else {
                          editor?.chain().focus().unsetHighlight().run();
                        }
                        close();
                      }}
                    />
                  )}
                </RibbonDropdown>
                <RibbonButton
                  size="icon"
                  icon={<RemoveFormatting size={14} strokeWidth={1.5} />}
                  ariaLabel="Biçimlendirmeyi Temizle"
                  tooltip="Biçimlendirmeyi Temizle"
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().unsetAllMarks().clearNodes().run()}
                />
              </div>
            </div>
          </RibbonGroup>

          <RibbonGroup label="Stiller">
            <RibbonDropdown
              size="lg"
              icon={<Heading size={16} strokeWidth={1.5} />}
              label={activeStyleLabel}
              tooltip="Paragraf Stili"
              items={styleItems}
              disabled={!editor}
            />
          </RibbonGroup>

          <RibbonGroup label="Paragraf">
            <div className="write-ribbon-stack">
              <div className="write-ribbon-row">
                <RibbonButton
                  size="icon"
                  icon={<AlignLeft size={14} strokeWidth={1.5} />}
                  ariaLabel="Sola Hizala"
                  tooltip="Sola Hizala"
                  active={Boolean(editor?.isActive({ textAlign: "left" }))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().setTextAlign("left").run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<AlignCenter size={14} strokeWidth={1.5} />}
                  ariaLabel="Ortala"
                  tooltip="Ortala"
                  active={Boolean(editor?.isActive({ textAlign: "center" }))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().setTextAlign("center").run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<AlignRight size={14} strokeWidth={1.5} />}
                  ariaLabel="Sağa Hizala"
                  tooltip="Sağa Hizala"
                  active={Boolean(editor?.isActive({ textAlign: "right" }))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().setTextAlign("right").run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<AlignJustify size={14} strokeWidth={1.5} />}
                  ariaLabel="İki Yana Yasla"
                  tooltip="İki Yana Yasla"
                  active={Boolean(editor?.isActive({ textAlign: "justify" }))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().setTextAlign("justify").run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<Quote size={14} strokeWidth={1.5} />}
                  ariaLabel="Alıntı"
                  tooltip="Alıntı"
                  active={Boolean(editor?.isActive("blockquote"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleBlockquote().run()}
                />
              </div>
              <div className="write-ribbon-row">
                <RibbonButton
                  size="icon"
                  icon={<List size={14} strokeWidth={1.5} />}
                  ariaLabel="Madde İşaretli Liste"
                  tooltip="Madde İşaretli Liste"
                  active={Boolean(editor?.isActive("bulletList"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleBulletList().run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<ListOrdered size={14} strokeWidth={1.5} />}
                  ariaLabel="Numaralı Liste"
                  tooltip="Numaralı Liste"
                  active={Boolean(editor?.isActive("orderedList"))}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleOrderedList().run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<IndentDecrease size={14} strokeWidth={1.5} />}
                  ariaLabel="Girinti Azalt"
                  tooltip="Girinti Azalt"
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().decreaseIndent().run()}
                />
                <RibbonButton
                  size="icon"
                  icon={<IndentIncrease size={14} strokeWidth={1.5} />}
                  ariaLabel="Girinti Artır"
                  tooltip="Girinti Artır"
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().increaseIndent().run()}
                />
                <RibbonDropdown
                  size="sm"
                  icon={<MoveVertical size={14} strokeWidth={1.5} />}
                  label={currentLineSpacing.toFixed(currentLineSpacing === 1.15 ? 2 : 1).replace(".", ",")}
                  tooltip="Satır Aralığı"
                  items={lineSpacingItems}
                  disabled={!editor}
                />
              </div>
            </div>
          </RibbonGroup>

          <RibbonGroup label="Düzenleme">
            <RibbonButton
              size="lg"
              icon={<Search size={16} strokeWidth={1.5} />}
              label="Bul / Değiştir"
              shortcut="Ctrl+H"
              onClick={onOpenFindReplace}
            />
          </RibbonGroup>
        </>
      ),
    },
    {
      id: "ekle",
      label: "Ekle",
      content: (
        <>
          <RibbonGroup label="Tablolar">
            <RibbonDropdown
              size="lg"
              icon={<TableIcon size={16} strokeWidth={1.5} />}
              label="Tablo"
              tooltip="Tablo Ekle"
              disabled={!editor}
            >
              {(close) => (
                <TableGridPicker
                  onPick={(rows, cols) => {
                    editor?.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run();
                    close();
                  }}
                />
              )}
            </RibbonDropdown>

            {inTable ? (
              <div className="write-ribbon-stack">
                <div className="write-ribbon-row">
                  <RibbonButton
                    size="sm"
                    icon={<Rows2 size={14} strokeWidth={1.5} />}
                    label="Satır Ekle"
                    tooltip="Alta Satır Ekle"
                    onClick={() => editor?.chain().focus().addRowAfter().run()}
                  />
                  <RibbonButton
                    size="sm"
                    icon={<Columns2 size={14} strokeWidth={1.5} />}
                    label="Sütun Ekle"
                    tooltip="Sağa Sütun Ekle"
                    onClick={() => editor?.chain().focus().addColumnAfter().run()}
                  />
                </div>
                <div className="write-ribbon-row">
                  <RibbonButton
                    size="sm"
                    icon={<Trash2 size={14} strokeWidth={1.5} />}
                    label="Satır Sil"
                    tooltip="Etkin Satırı Sil"
                    onClick={() => editor?.chain().focus().deleteRow().run()}
                  />
                  <RibbonButton
                    size="sm"
                    icon={<Trash2 size={14} strokeWidth={1.5} />}
                    label="Sütun Sil"
                    tooltip="Etkin Sütunu Sil"
                    onClick={() => editor?.chain().focus().deleteColumn().run()}
                  />
                  <RibbonButton
                    size="sm"
                    icon={<Trash2 size={14} strokeWidth={1.5} />}
                    label="Tabloyu Sil"
                    tooltip="Tabloyu Sil"
                    onClick={() => editor?.chain().focus().deleteTable().run()}
                  />
                </div>
              </div>
            ) : null}
          </RibbonGroup>

          <RibbonGroup label="Medya">
            <RibbonButton
              size="lg"
              icon={<ImagePlus size={16} strokeWidth={1.5} />}
              label="Resim"
              tooltip="Resim Ekle"
              disabled={!editor}
              onClick={onInsertImage}
            />
          </RibbonGroup>

          <RibbonGroup label="Sayfalar">
            <RibbonButton
              size="lg"
              icon={<FilePlus2 size={16} strokeWidth={1.5} />}
              label="Boş Sayfa"
              tooltip="Boş Sayfa Ekle"
              disabled={!editor}
              onClick={onInsertBlankPage}
            />
            <RibbonButton
              size="lg"
              icon={<SeparatorHorizontal size={16} strokeWidth={1.5} />}
              label="Sayfa Sonu"
              shortcut="Ctrl+Enter"
              disabled={!editor}
              onClick={() => editor?.chain().focus().insertPageBreak().run()}
            />
            <RibbonButton
              size="lg"
              icon={<Minus size={16} strokeWidth={1.5} />}
              label="Yatay Çizgi"
              tooltip="Yatay Çizgi Ekle"
              disabled={!editor}
              onClick={() => editor?.chain().focus().setHorizontalRule().run()}
            />
            <RibbonButton
              size="lg"
              icon={<LinkIcon size={16} strokeWidth={1.5} />}
              label="Bağlantı"
              tooltip="Bağlantı Ekle"
              shortcut="Ctrl+K"
              active={Boolean(editor?.isActive("link"))}
              disabled={!editor}
              onClick={onOpenLinkModal}
            />
          </RibbonGroup>

          <RibbonGroup label="Üstbilgi ve Altbilgi">
            <RibbonButton
              size="lg"
              icon={<PanelTop size={16} strokeWidth={1.5} />}
              label="Üstbilgi"
              onClick={onOpenHeaderFooterModal}
            />
            <RibbonButton
              size="lg"
              icon={<PanelBottom size={16} strokeWidth={1.5} />}
              label="Altbilgi"
              onClick={onOpenHeaderFooterModal}
            />
            <RibbonButton
              size="lg"
              icon={<Hash size={16} strokeWidth={1.5} />}
              label="Sayfa No"
              tooltip="Sayfa Numarası"
              active={showPageNumbers}
              onClick={onTogglePageNumbers}
            />
          </RibbonGroup>
        </>
      ),
    },
    {
      id: "sayfa-duzeni",
      label: "Sayfa Düzeni",
      content: (
        <>
          <RibbonGroup label="Sayfa Boyutu">
            <RibbonButton
              size="lg"
              icon={<File size={16} strokeWidth={1.5} />}
              label="A4"
              tooltip="A4 (210 × 297 mm)"
              active={pageSetup.size === "A4"}
              onClick={() => onPageSizeChange("A4")}
            />
            <RibbonButton
              size="lg"
              icon={<File size={16} strokeWidth={1.5} />}
              label="Letter"
              tooltip="Letter (215,9 × 279,4 mm)"
              active={pageSetup.size === "Letter"}
              onClick={() => onPageSizeChange("Letter")}
            />
          </RibbonGroup>

          <RibbonGroup label="Yönlendirme">
            <RibbonButton
              size="lg"
              icon={<RectangleVertical size={16} strokeWidth={1.5} />}
              label="Dikey"
              active={pageSetup.orientation === "Portrait"}
              onClick={() => onOrientationChange("Portrait")}
            />
            <RibbonButton
              size="lg"
              icon={<RectangleHorizontal size={16} strokeWidth={1.5} />}
              label="Yatay"
              active={pageSetup.orientation === "Landscape"}
              onClick={() => onOrientationChange("Landscape")}
            />
          </RibbonGroup>

          <RibbonGroup label="Kenar Boşlukları">
            <RibbonDropdown
              size="lg"
              icon={<RulerIcon size={16} strokeWidth={1.5} />}
              label="Kenar Boşlukları"
              items={marginItems}
            />
          </RibbonGroup>
        </>
      ),
    },
    {
      id: "gorunum",
      label: "Görünüm",
      content: (
        <>
          <RibbonGroup label="Yakınlaştırma">
            <RibbonButton
              size="lg"
              icon={<ZoomOut size={16} strokeWidth={1.5} />}
              label="Uzaklaştır"
              disabled={zoom <= 50}
              onClick={() => onZoomChange(Math.max(50, zoom - 10))}
            />
            <RibbonButton
              size="lg"
              icon={<span className="write-zoom-value">%{zoom}</span>}
              label="%100"
              tooltip="Yakınlaştırmayı Sıfırla (%100)"
              active={zoom === 100}
              onClick={() => onZoomChange(100)}
            />
            <RibbonButton
              size="lg"
              icon={<ZoomIn size={16} strokeWidth={1.5} />}
              label="Yakınlaştır"
              disabled={zoom >= 200}
              onClick={() => onZoomChange(Math.min(200, zoom + 10))}
            />
          </RibbonGroup>

          <RibbonGroup label="Göster">
            <RibbonButton
              size="lg"
              icon={<RulerIcon size={16} strokeWidth={1.5} />}
              label="Cetvel"
              active={showRuler}
              onClick={onToggleRuler}
            />
          </RibbonGroup>

          <RibbonGroup label="Tema">
            <div className="write-ribbon-stack">
              <div className="write-ribbon-row">
                <RibbonButton
                  size="sm"
                  icon={<Sun size={14} strokeWidth={1.5} />}
                  label="Açık"
                  tooltip="Açık Tema"
                  active={theme === "light"}
                  onClick={() => onThemeChange("light")}
                />
                <RibbonButton
                  size="sm"
                  icon={<Moon size={14} strokeWidth={1.5} />}
                  label="Koyu"
                  tooltip="Koyu Tema"
                  active={theme === "dark"}
                  onClick={() => onThemeChange("dark")}
                />
              </div>
              <div className="write-ribbon-row">
                <RibbonButton
                  size="sm"
                  icon={<Layers size={14} strokeWidth={1.5} />}
                  label="Cam"
                  tooltip="Cam Teması"
                  active={theme === "cam-light"}
                  onClick={() => onThemeChange("cam-light")}
                />
                <RibbonButton
                  size="sm"
                  icon={<Contrast size={14} strokeWidth={1.5} />}
                  label="Cam Koyu"
                  tooltip="Cam Koyu Teması"
                  active={theme === "cam-dark"}
                  onClick={() => onThemeChange("cam-dark")}
                />
              </div>
            </div>
            <RibbonButton
              size="lg"
              icon={<MoonStar size={16} strokeWidth={1.5} />}
              label="Koyu Sayfa"
              tooltip={
                isDarkTheme(theme)
                  ? "Koyu temada sayfayı koyu göster (yazdırma ve PDF etkilenmez)"
                  : "Yalnızca Koyu ve Cam Koyu temalarında kullanılabilir"
              }
              active={isDarkTheme(theme) && darkCanvas}
              disabled={!isDarkTheme(theme)}
              onClick={() => onDarkCanvasChange(!darkCanvas)}
            />
          </RibbonGroup>
        </>
      ),
    },
  ];
}

function TableGridPicker({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [hoverRow, setHoverRow] = useState(3);
  const [hoverCol, setHoverCol] = useState(4);

  return (
    <div className="write-table-picker" role="group" aria-label="Tablo Boyutu Seçici">
      <div className="write-table-picker-title">
        {hoverRow} × {hoverCol} Tablo
      </div>
      <div className="write-table-picker-grid">
        {Array.from({ length: 6 }).map((_, rIdx) =>
          Array.from({ length: 8 }).map((__, cIdx) => {
            const row = rIdx + 1;
            const col = cIdx + 1;
            const selected = row <= hoverRow && col <= hoverCol;
            return (
              <button
                key={`${row}-${col}`}
                type="button"
                className={`write-table-picker-cell${selected ? " is-selected" : ""}`}
                onMouseEnter={() => {
                  setHoverRow(row);
                  setHoverCol(col);
                }}
                onFocus={() => {
                  setHoverRow(row);
                  setHoverCol(col);
                }}
                onClick={() => onPick(row, col)}
                aria-label={`${row} satır ${col} sütun tablo ekle`}
              />
            );
          })
        )}
      </div>
    </div>
  );
}
