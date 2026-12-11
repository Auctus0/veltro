import { useEffect, useState } from "react";
import { Ban } from "lucide-react";

const THEME_COLOR_ROWS: Array<Array<{ hex: string; name: string }>> = [
  [
    { hex: "#FFFFFF", name: "Beyaz" },
    { hex: "#000000", name: "Siyah" },
    { hex: "#E7E6E6", name: "Açık Gri" },
    { hex: "#44546A", name: "Koyu Gri Mavi" },
    { hex: "#4472C4", name: "Mavi" },
    { hex: "#ED7D31", name: "Turuncu" },
    { hex: "#A5A5A5", name: "Gri" },
    { hex: "#FFC000", name: "Altın" },
    { hex: "#5B9BD5", name: "Açık Mavi" },
    { hex: "#70AD47", name: "Yeşil" },
  ],
  [
    { hex: "#F2F2F2", name: "Beyaz %5 Koyu" },
    { hex: "#7F7F7F", name: "Siyah %50 Açık" },
    { hex: "#D0CECE", name: "Açık Gri %10 Koyu" },
    { hex: "#D6DCE4", name: "Koyu Gri Mavi %80 Açık" },
    { hex: "#D9E1F2", name: "Mavi %80 Açık" },
    { hex: "#FCE4D6", name: "Turuncu %80 Açık" },
    { hex: "#EDEDED", name: "Gri %80 Açık" },
    { hex: "#FFF2CC", name: "Altın %80 Açık" },
    { hex: "#DDEBF7", name: "Açık Mavi %80 Açık" },
    { hex: "#E2EFDA", name: "Yeşil %80 Açık" },
  ],
  [
    { hex: "#D9D9D9", name: "Beyaz %15 Koyu" },
    { hex: "#595959", name: "Siyah %35 Açık" },
    { hex: "#AEAAAA", name: "Açık Gri %25 Koyu" },
    { hex: "#ACB9CA", name: "Koyu Gri Mavi %60 Açık" },
    { hex: "#B4C6E7", name: "Mavi %60 Açık" },
    { hex: "#F8CBAD", name: "Turuncu %60 Açık" },
    { hex: "#DBDBDB", name: "Gri %60 Açık" },
    { hex: "#FFE699", name: "Altın %60 Açık" },
    { hex: "#BDD7EE", name: "Açık Mavi %60 Açık" },
    { hex: "#C6E0B4", name: "Yeşil %60 Açık" },
  ],
  [
    { hex: "#BFBFBF", name: "Beyaz %25 Koyu" },
    { hex: "#3F3F3F", name: "Siyah %25 Açık" },
    { hex: "#757171", name: "Açık Gri %50 Koyu" },
    { hex: "#8497B0", name: "Koyu Gri Mavi %40 Açık" },
    { hex: "#8EA9DB", name: "Mavi %40 Açık" },
    { hex: "#F4B084", name: "Turuncu %40 Açık" },
    { hex: "#C9C9C9", name: "Gri %40 Açık" },
    { hex: "#FFD966", name: "Altın %40 Açık" },
    { hex: "#9BC2E6", name: "Açık Mavi %40 Açık" },
    { hex: "#A9D08E", name: "Yeşil %40 Açık" },
  ],
  [
    { hex: "#A6A6A6", name: "Beyaz %35 Koyu" },
    { hex: "#262626", name: "Siyah %15 Açık" },
    { hex: "#3A3838", name: "Açık Gri %75 Koyu" },
    { hex: "#333F4F", name: "Koyu Gri Mavi %25 Koyu" },
    { hex: "#305496", name: "Mavi %25 Koyu" },
    { hex: "#C65911", name: "Turuncu %25 Koyu" },
    { hex: "#7B7B7B", name: "Gri %25 Koyu" },
    { hex: "#BF8F00", name: "Altın %25 Koyu" },
    { hex: "#2F75B5", name: "Açık Mavi %25 Koyu" },
    { hex: "#548235", name: "Yeşil %25 Koyu" },
  ],
  [
    { hex: "#808080", name: "Beyaz %50 Koyu" },
    { hex: "#0D0D0D", name: "Siyah %5 Açık" },
    { hex: "#161616", name: "Açık Gri %90 Koyu" },
    { hex: "#222B35", name: "Koyu Gri Mavi %50 Koyu" },
    { hex: "#203764", name: "Mavi %50 Koyu" },
    { hex: "#833C0C", name: "Turuncu %50 Koyu" },
    { hex: "#525252", name: "Gri %50 Koyu" },
    { hex: "#806000", name: "Altın %50 Koyu" },
    { hex: "#1F4E78", name: "Açık Mavi %50 Koyu" },
    { hex: "#375623", name: "Yeşil %50 Koyu" },
  ],
];

const STANDARD_COLORS: Array<{ hex: string; name: string }> = [
  { hex: "#C00000", name: "Koyu Kırmızı" },
  { hex: "#FF0000", name: "Kırmızı" },
  { hex: "#FFC000", name: "Turuncu" },
  { hex: "#FFFF00", name: "Sarı" },
  { hex: "#92D050", name: "Açık Yeşil" },
  { hex: "#00B050", name: "Yeşil" },
  { hex: "#00B0F0", name: "Açık Mavi" },
  { hex: "#0070C0", name: "Mavi" },
  { hex: "#002060", name: "Koyu Mavi" },
  { hex: "#7030A0", name: "Mor" },
];

export interface ColorPickerProps {
  value?: string | null;
  onChange: (color: string | null) => void;
  allowNoColor?: boolean;
  noColorLabel?: string;
  darkCanvasNotice?: boolean;
}

function normalizeHex(raw: string): string | null {
  const trimmed = raw.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) {
    return withHash.toUpperCase();
  }
  return null;
}

export function ColorPicker({
  value,
  onChange,
  allowNoColor = true,
  noColorLabel = "Renk Yok",
  darkCanvasNotice = false,
}: ColorPickerProps) {
  const normalizedValue = value ? value.toUpperCase() : "";
  const [hexDraft, setHexDraft] = useState(normalizedValue || "#185ABD");

  useEffect(() => {
    if (normalizedValue) {
      setHexDraft(normalizedValue);
    }
  }, [normalizedValue]);

  const handleApplyHex = () => {
    const valid = normalizeHex(hexDraft);
    if (valid) {
      onChange(valid);
    }
  };

  return (
    <div className="veltro-color-picker" role="group" aria-label="Renk Seçici">
      <div>
        <div className="veltro-color-section-label">Tema Renkleri</div>
        <div className="veltro-color-grid">
          {THEME_COLOR_ROWS.flat().map((swatch) => (
            <button
              key={swatch.hex}
              type="button"
              className={`veltro-color-swatch${normalizedValue === swatch.hex ? " is-selected" : ""}`}
              style={{ backgroundColor: swatch.hex }}
              title={`${swatch.name} (${swatch.hex})`}
              aria-label={`${swatch.name} (${swatch.hex})`}
              onClick={() => onChange(swatch.hex)}
            />
          ))}
        </div>
      </div>

      <div>
        <div className="veltro-color-section-label">Standart Renkler</div>
        <div className="veltro-color-grid">
          {STANDARD_COLORS.map((swatch) => (
            <button
              key={swatch.hex}
              type="button"
              className={`veltro-color-swatch${normalizedValue === swatch.hex ? " is-selected" : ""}`}
              style={{ backgroundColor: swatch.hex }}
              title={`${swatch.name} (${swatch.hex})`}
              aria-label={`${swatch.name} (${swatch.hex})`}
              onClick={() => onChange(swatch.hex)}
            />
          ))}
        </div>
      </div>

      <div>
        <div className="veltro-color-section-label">Özel Renk</div>
        <div className="veltro-color-custom-row">
          <input
            type="color"
            className="veltro-color-native-input"
            value={normalizeHex(hexDraft) ?? "#185ABD"}
            onChange={(e) => {
              const next = e.target.value.toUpperCase();
              setHexDraft(next);
              onChange(next);
            }}
            aria-label="Özel renk seç"
            title="Özel renk seç"
          />
          <input
            type="text"
            className="veltro-input veltro-color-hex-input"
            value={hexDraft}
            onChange={(e) => setHexDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleApplyHex();
              }
            }}
            placeholder="#RRGGBB"
            aria-label="Onaltılık renk kodu"
            maxLength={7}
          />
          <button
            type="button"
            className="veltro-btn veltro-btn--sm"
            onClick={handleApplyHex}
            disabled={!normalizeHex(hexDraft)}
          >
            Uygula
          </button>
        </div>
      </div>

      {allowNoColor ? (
        <button
          type="button"
          className="veltro-color-none-btn"
          onClick={() => onChange(null)}
        >
          <Ban size={13} strokeWidth={1.5} />
          <span>{noColorLabel}</span>
        </button>
      ) : null}

      {darkCanvasNotice ? (
        <div className="veltro-color-dark-notice">
          Koyu çalışma alanında renkler okunabilirlik için uyarlanır
        </div>
      ) : null}
    </div>
  );
}
