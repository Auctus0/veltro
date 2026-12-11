import { useState } from "react";
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bold,
  Circle,
  Contrast,
  Copy,
  Image as ImageIcon,
  Italic,
  Layers,
  Minus,
  Moon,
  MoonStar,
  PaintBucket,
  Palette,
  Play,
  PlusSquare,
  RectangleHorizontal,
  Square,
  Sun,
  Table,
  Trash2,
  Triangle,
  Type,
  Underline,
} from "lucide-react";
import {
  ColorPicker,
  FontPicker,
  FontSizePicker,
  isDarkTheme,
  mapTextForDarkCanvas,
  RibbonButton,
  RibbonDivider,
  RibbonDropdown,
  RibbonGroup,
  type RibbonTab,
  type ThemeMode,
} from "@veltro/ui";
import {
  DECK_THEMES,
  type AspectRatio,
  type ShapeKind,
  type SlideElement,
  type SlideLayout,
  type SlideTextStyle,
  type SlideTransition,
  type TextAlign,
} from "../types/presentation.ts";

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

export interface BuildDeckRibbonOptions {
  theme?: ThemeMode;
  activeSlideIndex: number;
  slideCount: number;
  aspectRatio: AspectRatio;
  themeId: string;
  slideBackground: string;
  slideTransition: SlideTransition;
  selectedElement: SlideElement | null;
  selectedCount: number;
  onAddSlide: (layout: SlideLayout) => void;
  onDuplicateSlide: () => void;
  onDeleteSlide: () => void;
  onUpdateTextStyle: (patch: Partial<SlideTextStyle>) => void;
  onUpdateFillColor: (color: string | null) => void;
  onUpdateStrokeColor: (color: string | null) => void;
  onAlignElements: (alignment: AlignMode) => void;
  onReorderZ: (action: "forward" | "backward" | "front" | "back") => void;
  onDeleteElement: () => void;
  onAddTextBox: () => void;
  onAddShape: (kind: ShapeKind) => void;
  onTriggerImageUpload: () => void;
  onAddTable: (rows: number, cols: number) => void;
  onChangeAspectRatio: (ratio: AspectRatio) => void;
  onApplyTheme: (themeId: string) => void;
  onChangeSlideBackground: (color: string) => void;
  onChangeTransition: (transition: SlideTransition) => void;
  onApplyTransitionToAll: () => void;
  onStartPresenter: (fromIndex: number) => void;
  onThemeChange: (theme: ThemeMode) => void;
  darkCanvas: boolean;
  onDarkCanvasChange: (enabled: boolean) => void;
}

function getElementTextStyle(el: SlideElement | null): SlideTextStyle | null {
  if (!el) return null;
  if ("TextBox" in el.kind) return el.kind.TextBox.text_style;
  if ("Shape" in el.kind) return el.kind.Shape.text_style;
  return null;
}

function getElementFill(el: SlideElement | null): string | null {
  if (!el) return null;
  if ("TextBox" in el.kind) return el.kind.TextBox.fill;
  if ("Shape" in el.kind) return el.kind.Shape.fill;
  if ("Table" in el.kind) return el.kind.Table.header_fill;
  return null;
}

function getElementStroke(el: SlideElement | null): string | null {
  if (!el) return null;
  if ("TextBox" in el.kind) return el.kind.TextBox.stroke;
  if ("Shape" in el.kind) return el.kind.Shape.stroke;
  return null;
}

function TableDimensionPicker({
  onSelect,
}: {
  onSelect: (rows: number, cols: number) => void;
}) {
  const [hover, setHover] = useState<{ r: number; c: number }>({ r: 3, c: 3 });

  return (
    <div className="deck-table-picker">
      <div className="deck-table-picker-title">
        {hover.r} × {hover.c} Tablo
      </div>
      <div className="deck-table-picker-grid">
        {Array.from({ length: 6 }, (_, rIdx) =>
          Array.from({ length: 8 }, (__, cIdx) => {
            const r = rIdx + 1;
            const c = cIdx + 1;
            const active = r <= hover.r && c <= hover.c;
            return (
              <button
                key={`${r}-${c}`}
                type="button"
                className={`deck-table-picker-cell${active ? " is-selected" : ""}`}
                onMouseEnter={() => setHover({ r, c })}
                onClick={() => onSelect(r, c)}
                aria-label={`${r} satır ${c} sütun tablo`}
              />
            );
          })
        )}
      </div>
    </div>
  );
}

export function buildDeckRibbonTabs(opts: BuildDeckRibbonOptions): RibbonTab[] {
  const textStyle = getElementTextStyle(opts.selectedElement);
  const hasTextTarget = textStyle !== null;
  const hasElement = opts.selectedCount > 0;
  const currentFill = getElementFill(opts.selectedElement);
  const currentStroke = getElementStroke(opts.selectedElement);
  const rawTextColor = textStyle?.color ?? null;
  const isDarkCanvas = isDarkTheme(opts.theme ?? "light") && opts.darkCanvas;
  const deckSurfaceBg = opts.theme === "cam-dark" ? "#1B1D24" : "#23252B";
  const indicatorTextColor = isDarkCanvas
    ? mapTextForDarkCanvas(rawTextColor, deckSurfaceBg)
    : (rawTextColor ?? "#242424");

  return [
    {
      id: "giris",
      label: "Giriş",
      content: (
        <>
          <RibbonGroup label="Slaytlar">
            <RibbonDropdown
              size="lg"
              icon={<PlusSquare size={16} strokeWidth={1.5} />}
              label="Yeni Slayt"
              tooltip="Yeni slayt yerleşimi seçin"
              items={[
                {
                  id: "Title",
                  label: "Başlık Slaytı",
                  onSelect: () => opts.onAddSlide("Title"),
                },
                {
                  id: "TitleAndContent",
                  label: "Başlık ve İçerik",
                  onSelect: () => opts.onAddSlide("TitleAndContent"),
                },
                {
                  id: "TwoColumn",
                  label: "İki Sütun",
                  onSelect: () => opts.onAddSlide("TwoColumn"),
                },
                {
                  id: "SectionHeader",
                  label: "Bölüm Başlığı",
                  onSelect: () => opts.onAddSlide("SectionHeader"),
                },
                {
                  id: "Blank",
                  label: "Boş",
                  dividerBefore: true,
                  onSelect: () => opts.onAddSlide("Blank"),
                },
              ]}
            />
            <div className="deck-ribbon-col">
              <RibbonButton
                size="sm"
                icon={<Copy size={14} strokeWidth={1.5} />}
                label="Slaytı Çoğalt"
                onClick={opts.onDuplicateSlide}
              />
              <RibbonButton
                size="sm"
                icon={<Trash2 size={14} strokeWidth={1.5} />}
                label="Slaytı Sil"
                disabled={opts.slideCount <= 1}
                onClick={opts.onDeleteSlide}
              />
            </div>
          </RibbonGroup>

          <RibbonDivider />

          <RibbonGroup label="Yazı Tipi">
            <div className="deck-ribbon-stack">
              <div className="deck-ribbon-row">
                <FontPicker
                  value={textStyle?.font_family ?? "Segoe UI"}
                  disabled={!hasTextTarget}
                  onChange={(font_family) => opts.onUpdateTextStyle({ font_family })}
                />
                <FontSizePicker
                  value={Math.round(textStyle?.font_size_pt ?? 20)}
                  disabled={!hasTextTarget}
                  onChange={(font_size_pt) => opts.onUpdateTextStyle({ font_size_pt })}
                />
              </div>
              <div className="deck-ribbon-row">
                <RibbonButton
                  size="icon"
                  icon={<Bold size={14} strokeWidth={1.75} />}
                  tooltip="Kalın"
                  shortcut="Ctrl+B"
                  active={Boolean(textStyle?.bold)}
                  disabled={!hasTextTarget}
                  onClick={() => opts.onUpdateTextStyle({ bold: !textStyle?.bold })}
                />
                <RibbonButton
                  size="icon"
                  icon={<Italic size={14} strokeWidth={1.75} />}
                  tooltip="İtalik"
                  shortcut="Ctrl+I"
                  active={Boolean(textStyle?.italic)}
                  disabled={!hasTextTarget}
                  onClick={() => opts.onUpdateTextStyle({ italic: !textStyle?.italic })}
                />
                <RibbonButton
                  size="icon"
                  icon={<Underline size={14} strokeWidth={1.75} />}
                  tooltip="Altı Çizili"
                  shortcut="Ctrl+U"
                  active={Boolean(textStyle?.underline)}
                  disabled={!hasTextTarget}
                  onClick={() => opts.onUpdateTextStyle({ underline: !textStyle?.underline })}
                />
                <RibbonDropdown
                  size="icon"
                  disabled={!hasTextTarget}
                  tooltip="Metin Rengi"
                  ariaLabel="Metin Rengi"
                  icon={
                    <span className="deck-color-icon">
                      <span className="deck-color-letter">A</span>
                      <span
                        className="deck-color-bar"
                        style={{ backgroundColor: indicatorTextColor }}
                      />
                    </span>
                  }
                >
                  {(close) => (
                    <ColorPicker
                      value={rawTextColor}
                      allowNoColor
                      noColorLabel="Otomatik"
                      darkCanvasNotice={isDarkCanvas}
                      onChange={(color) => {
                        opts.onUpdateTextStyle({ color });
                        close();
                      }}
                    />
                  )}
                </RibbonDropdown>
                <RibbonDivider />
                {(
                  [
                    { align: "Left", icon: <AlignLeft size={14} strokeWidth={1.5} />, tip: "Sola Hizala" },
                    { align: "Center", icon: <AlignCenter size={14} strokeWidth={1.5} />, tip: "Ortala" },
                    { align: "Right", icon: <AlignRight size={14} strokeWidth={1.5} />, tip: "Sağa Hizala" },
                  ] as Array<{ align: TextAlign; icon: React.ReactNode; tip: string }>
                ).map((item) => (
                  <RibbonButton
                    key={item.align}
                    size="icon"
                    icon={item.icon}
                    tooltip={item.tip}
                    active={textStyle?.align === item.align}
                    disabled={!hasTextTarget}
                    onClick={() => opts.onUpdateTextStyle({ align: item.align })}
                  />
                ))}
              </div>
            </div>
          </RibbonGroup>

          <RibbonDivider />

          <RibbonGroup label="Şekil ve Dolgu">
            <div className="deck-ribbon-col">
              <RibbonDropdown
                size="sm"
                disabled={!hasElement}
                label="Dolgu"
                tooltip="Dolgu Rengi"
                icon={
                  <span className="deck-color-inline">
                    <PaintBucket size={14} strokeWidth={1.5} />
                    <span
                      className="deck-color-dot"
                      style={{ backgroundColor: currentFill ?? "transparent" }}
                    />
                  </span>
                }
              >
                {(close) => (
                  <ColorPicker
                    value={currentFill}
                    allowNoColor
                    noColorLabel="Dolgu Yok"
                    darkCanvasNotice={isDarkCanvas}
                    onChange={(color) => {
                      opts.onUpdateFillColor(color);
                      close();
                    }}
                  />
                )}
              </RibbonDropdown>
              <RibbonDropdown
                size="sm"
                disabled={!hasElement || (opts.selectedElement ? "Image" in opts.selectedElement.kind || "Table" in opts.selectedElement.kind : false)}
                label="Kenarlık"
                tooltip="Kenarlık Rengi"
                icon={
                  <span className="deck-color-inline">
                    <Square size={14} strokeWidth={1.5} />
                    <span
                      className="deck-color-dot"
                      style={{ backgroundColor: currentStroke ?? "transparent" }}
                    />
                  </span>
                }
              >
                {(close) => (
                  <ColorPicker
                    value={currentStroke}
                    allowNoColor
                    noColorLabel="Kenarlık Yok"
                    darkCanvasNotice={isDarkCanvas}
                    onChange={(color) => {
                      opts.onUpdateStrokeColor(color);
                      close();
                    }}
                  />
                )}
              </RibbonDropdown>
            </div>
          </RibbonGroup>

          <RibbonDivider />

          <RibbonGroup label="Düzenle">
            <RibbonDropdown
              size="lg"
              disabled={!hasElement}
              icon={<AlignStartVertical size={16} strokeWidth={1.5} />}
              label="Hizala"
              tooltip="Seçili öğeleri hizala"
              items={[
                {
                  id: "align-left",
                  label: "Sola Hizala",
                  icon: <AlignStartVertical size={14} />,
                  onSelect: () => opts.onAlignElements("left"),
                },
                {
                  id: "align-center",
                  label: "Yatay Ortala",
                  icon: <AlignCenterVertical size={14} />,
                  onSelect: () => opts.onAlignElements("center"),
                },
                {
                  id: "align-right",
                  label: "Sağa Hizala",
                  icon: <AlignEndVertical size={14} />,
                  onSelect: () => opts.onAlignElements("right"),
                },
                {
                  id: "align-top",
                  label: "Üste Hizala",
                  icon: <AlignStartHorizontal size={14} />,
                  dividerBefore: true,
                  onSelect: () => opts.onAlignElements("top"),
                },
                {
                  id: "align-middle",
                  label: "Dikey Ortala",
                  icon: <AlignCenterHorizontal size={14} />,
                  onSelect: () => opts.onAlignElements("middle"),
                },
                {
                  id: "align-bottom",
                  label: "Alta Hizala",
                  icon: <AlignEndHorizontal size={14} />,
                  onSelect: () => opts.onAlignElements("bottom"),
                },
              ]}
            />
            <RibbonDropdown
              size="lg"
              disabled={!hasElement}
              icon={<Layers size={16} strokeWidth={1.5} />}
              label="Sırala"
              tooltip="Katman sıralaması"
              items={[
                {
                  id: "forward",
                  label: "Öne Getir",
                  icon: <ArrowUp size={14} />,
                  onSelect: () => opts.onReorderZ("forward"),
                },
                {
                  id: "backward",
                  label: "Arkaya Gönder",
                  icon: <ArrowDown size={14} />,
                  onSelect: () => opts.onReorderZ("backward"),
                },
                {
                  id: "front",
                  label: "En Öne Getir",
                  dividerBefore: true,
                  onSelect: () => opts.onReorderZ("front"),
                },
                {
                  id: "back",
                  label: "En Arkaya Gönder",
                  onSelect: () => opts.onReorderZ("back"),
                },
              ]}
            />
            <RibbonButton
              size="lg"
              icon={<Trash2 size={16} strokeWidth={1.5} />}
              label="Öğeyi Sil"
              disabled={!hasElement}
              shortcut="Del"
              onClick={opts.onDeleteElement}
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
          <RibbonGroup label="Metin">
            <RibbonButton
              size="lg"
              icon={<Type size={16} strokeWidth={1.5} />}
              label="Metin Kutusu"
              onClick={opts.onAddTextBox}
            />
          </RibbonGroup>

          <RibbonDivider />

          <RibbonGroup label="Şekiller">
            <div className="deck-ribbon-stack">
              <div className="deck-ribbon-row">
                <RibbonButton
                  size="sm"
                  icon={<Square size={14} strokeWidth={1.5} />}
                  label="Dikdörtgen"
                  onClick={() => opts.onAddShape("Rect")}
                />
                <RibbonButton
                  size="sm"
                  icon={<RectangleHorizontal size={14} strokeWidth={1.5} />}
                  label="Yuvarlatılmış"
                  onClick={() => opts.onAddShape("RoundedRect")}
                />
                <RibbonButton
                  size="sm"
                  icon={<Circle size={14} strokeWidth={1.5} />}
                  label="Daire"
                  onClick={() => opts.onAddShape("Ellipse")}
                />
              </div>
              <div className="deck-ribbon-row">
                <RibbonButton
                  size="sm"
                  icon={<Triangle size={14} strokeWidth={1.5} />}
                  label="Üçgen"
                  onClick={() => opts.onAddShape("Triangle")}
                />
                <RibbonButton
                  size="sm"
                  icon={<ArrowRight size={14} strokeWidth={1.5} />}
                  label="Ok"
                  onClick={() => opts.onAddShape("Arrow")}
                />
                <RibbonButton
                  size="sm"
                  icon={<Minus size={14} strokeWidth={1.5} />}
                  label="Çizgi"
                  onClick={() => opts.onAddShape("Line")}
                />
              </div>
            </div>
          </RibbonGroup>

          <RibbonDivider />

          <RibbonGroup label="Medya ve Tablo">
            <RibbonButton
              size="lg"
              icon={<ImageIcon size={16} strokeWidth={1.5} />}
              label="Resim Ekle"
              onClick={opts.onTriggerImageUpload}
            />
            <RibbonDropdown
              size="lg"
              icon={<Table size={16} strokeWidth={1.5} />}
              label="Tablo Ekle"
              tooltip="Tablo boyutunu seçin"
            >
              {(close) => (
                <TableDimensionPicker
                  onSelect={(rows, cols) => {
                    opts.onAddTable(rows, cols);
                    close();
                  }}
                />
              )}
            </RibbonDropdown>
          </RibbonGroup>
        </>
      ),
    },
    {
      id: "tasarim",
      label: "Tasarım",
      content: (
        <>
          <RibbonGroup label="Slayt Boyutu">
            <div className="deck-ribbon-col">
              <RibbonButton
                size="sm"
                label="16:9 Geniş Ekran"
                active={opts.aspectRatio === "Ratio16x9"}
                onClick={() => opts.onChangeAspectRatio("Ratio16x9")}
              />
              <RibbonButton
                size="sm"
                label="4:3 Standart"
                active={opts.aspectRatio === "Ratio4x3"}
                onClick={() => opts.onChangeAspectRatio("Ratio4x3")}
              />
            </div>
          </RibbonGroup>

          <RibbonDivider />

          <RibbonGroup label="Temalar">
            <div className="deck-theme-gallery">
              {DECK_THEMES.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  className={`deck-theme-card${opts.themeId === theme.id ? " is-active" : ""}`}
                  onClick={() => opts.onApplyTheme(theme.id)}
                  title={theme.name}
                >
                  <span
                    className="deck-theme-swatch"
                    style={{ backgroundColor: theme.backgroundColor }}
                  >
                    <span
                      className="deck-theme-swatch-bar"
                      style={{ backgroundColor: theme.accentColor }}
                    />
                    <span
                      className="deck-theme-swatch-title"
                      style={{ color: theme.titleColor }}
                    >
                      Aa
                    </span>
                  </span>
                  <span className="deck-theme-name">{theme.name}</span>
                </button>
              ))}
            </div>
          </RibbonGroup>

          <RibbonDivider />

          <RibbonGroup label="Özelleştir">
            <RibbonDropdown
              size="lg"
              icon={<Palette size={16} strokeWidth={1.5} />}
              label="Arka Plan"
              tooltip="Slayt Arka Plan Rengi"
            >
              {(close) => (
                <ColorPicker
                  value={opts.slideBackground}
                  allowNoColor={false}
                  onChange={(color) => {
                    if (color) opts.onChangeSlideBackground(color);
                    close();
                  }}
                />
              )}
            </RibbonDropdown>
          </RibbonGroup>
        </>
      ),
    },
    {
      id: "gecisler",
      label: "Geçişler",
      content: (
        <>
          <RibbonGroup label="Slayt Geçişi">
            <RibbonButton
              size="lg"
              label="Yok"
              active={opts.slideTransition === "None"}
              onClick={() => opts.onChangeTransition("None")}
            />
            <RibbonButton
              size="lg"
              label="Solma"
              active={opts.slideTransition === "Fade"}
              onClick={() => opts.onChangeTransition("Fade")}
            />
            <RibbonButton
              size="lg"
              label="Kaydırma"
              active={opts.slideTransition === "Slide"}
              onClick={() => opts.onChangeTransition("Slide")}
            />
          </RibbonGroup>

          <RibbonDivider />

          <RibbonGroup label="Zamanlama">
            <RibbonButton
              size="lg"
              label="Tümüne Uygula"
              tooltip="Geçerli slayt geçişini tüm slaytlara uygula"
              onClick={opts.onApplyTransitionToAll}
            />
          </RibbonGroup>
        </>
      ),
    },
    {
      id: "gosteri",
      label: "Slayt Gösterisi",
      content: (
        <RibbonGroup label="Slayt Gösterisini Başlat">
          <RibbonButton
            size="lg"
            icon={<Play size={16} strokeWidth={1.5} />}
            label="Baştan Başlat"
            shortcut="F5"
            onClick={() => opts.onStartPresenter(0)}
          />
          <RibbonButton
            size="lg"
            icon={<Play size={16} strokeWidth={1.5} />}
            label="Geçerli Slayttan"
            shortcut="Shift+F5"
            onClick={() => opts.onStartPresenter(opts.activeSlideIndex)}
          />
        </RibbonGroup>
      ),
    },
    {
      id: "gorunum",
      label: "Görünüm",
      content: (
        <RibbonGroup label="Tema">
          <div className="deck-ribbon-stack">
            <div className="deck-ribbon-row">
              <RibbonButton
                size="sm"
                icon={<Sun size={14} strokeWidth={1.5} />}
                label="Açık"
                tooltip="Açık Tema"
                active={opts.theme === "light"}
                onClick={() => opts.onThemeChange("light")}
              />
              <RibbonButton
                size="sm"
                icon={<Moon size={14} strokeWidth={1.5} />}
                label="Koyu"
                tooltip="Koyu Tema"
                active={opts.theme === "dark"}
                onClick={() => opts.onThemeChange("dark")}
              />
            </div>
            <div className="deck-ribbon-row">
              <RibbonButton
                size="sm"
                icon={<Layers size={14} strokeWidth={1.5} />}
                label="Cam"
                tooltip="Cam Teması"
                active={opts.theme === "cam-light"}
                onClick={() => opts.onThemeChange("cam-light")}
              />
              <RibbonButton
                size="sm"
                icon={<Contrast size={14} strokeWidth={1.5} />}
                label="Cam Koyu"
                tooltip="Cam Koyu Teması"
                active={opts.theme === "cam-dark"}
                onClick={() => opts.onThemeChange("cam-dark")}
              />
            </div>
          </div>
          <RibbonButton
            size="lg"
            icon={<MoonStar size={16} strokeWidth={1.5} />}
            label="Koyu Tuval"
            tooltip={
              isDarkTheme(opts.theme ?? "light")
                ? "Koyu temada slayt tuvalini koyu göster (sunum modu ve PDF etkilenmez)"
                : "Yalnızca Koyu ve Cam Koyu temalarında kullanılabilir"
            }
            active={isDarkTheme(opts.theme ?? "light") && opts.darkCanvas}
            disabled={!isDarkTheme(opts.theme ?? "light")}
            onClick={() => opts.onDarkCanvasChange(!opts.darkCanvas)}
          />
        </RibbonGroup>
      ),
    },
  ];
}
