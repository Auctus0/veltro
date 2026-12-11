export const VELTRO_FONTS = [
  "Segoe UI",
  "Calibri",
  "Arial",
  "Times New Roman",
  "Georgia",
  "Consolas",
  "Verdana",
  "Tahoma",
  "Trebuchet MS",
] as const;

export const VELTRO_FONT_SIZES = [
  8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72,
] as const;

export interface FontPickerProps {
  value: string;
  onChange: (font: string) => void;
  fonts?: readonly string[];
  disabled?: boolean;
  className?: string;
}

export function FontPicker({
  value,
  onChange,
  fonts = VELTRO_FONTS,
  disabled = false,
  className = "",
}: FontPickerProps) {
  const options = fonts.includes(value) ? fonts : [value, ...fonts].filter(Boolean);

  return (
    <select
      className={`veltro-select veltro-select--sm veltro-font-picker ${className}`.trim()}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label="Yazı Tipi"
      title="Yazı Tipi"
      style={{ fontFamily: value || undefined }}
    >
      {options.map((font) => (
        <option key={font} value={font} style={{ fontFamily: font }}>
          {font}
        </option>
      ))}
    </select>
  );
}

export interface FontSizePickerProps {
  value: number;
  onChange: (size: number) => void;
  sizes?: readonly number[];
  disabled?: boolean;
  className?: string;
}

export function FontSizePicker({
  value,
  onChange,
  sizes = VELTRO_FONT_SIZES,
  disabled = false,
  className = "",
}: FontSizePickerProps) {
  const options = sizes.includes(value)
    ? sizes
    : [...sizes, value].filter((n) => Number.isFinite(n) && n >= 8 && n <= 72).sort((a, b) => a - b);

  return (
    <select
      className={`veltro-select veltro-select--sm veltro-font-size-picker ${className}`.trim()}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      disabled={disabled}
      aria-label="Yazı Tipi Boyutu"
      title="Yazı Tipi Boyutu (nk)"
    >
      {options.map((size) => (
        <option key={size} value={size}>
          {size}
        </option>
      ))}
    </select>
  );
}
