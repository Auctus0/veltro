import type { ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import type { StatusViewControl } from "../types.ts";

export interface StatusBarProps {
  left?: ReactNode;
  right?: ReactNode;
  viewControls?: StatusViewControl[];
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  zoomStep?: number;
  onZoomChange?: (zoom: number) => void;
}

export function StatusBar({
  left,
  right,
  viewControls,
  zoom = 100,
  minZoom = 50,
  maxZoom = 200,
  zoomStep = 10,
  onZoomChange,
}: StatusBarProps) {
  const clampedZoom = Math.min(maxZoom, Math.max(minZoom, Math.round(zoom)));

  const handleStep = (delta: number) => {
    if (!onZoomChange) return;
    const next = Math.min(maxZoom, Math.max(minZoom, clampedZoom + delta));
    onZoomChange(next);
  };

  return (
    <footer className="veltro-statusbar" role="status" aria-label="Durum Çubuğu">
      <div className="veltro-statusbar-left">{left}</div>
      <div className="veltro-statusbar-right">
        {right}
        {viewControls && viewControls.length > 0 ? (
          <div className="veltro-statusbar-views" role="group" aria-label="Görünüm Seçenekleri">
            {viewControls.map((control) => (
              <button
                key={control.id}
                type="button"
                className={`veltro-statusbar-view-btn${control.active ? " is-active" : ""}`}
                onClick={control.onClick}
                title={control.label}
                aria-label={control.label}
                aria-pressed={control.active}
              >
                {control.icon}
                <span>{control.label}</span>
              </button>
            ))}
          </div>
        ) : null}

        {onZoomChange ? (
          <div className="veltro-zoom-controls" aria-label="Yakınlaştırma Kontrolleri">
            <button
              type="button"
              className="veltro-zoom-btn"
              onClick={() => handleStep(-zoomStep)}
              disabled={clampedZoom <= minZoom}
              title="Uzaklaştır"
              aria-label="Uzaklaştır"
            >
              <Minus size={12} strokeWidth={1.5} />
            </button>
            <input
              type="range"
              className="veltro-zoom-slider"
              min={minZoom}
              max={maxZoom}
              step={zoomStep}
              value={clampedZoom}
              onChange={(e) => onZoomChange(Number(e.target.value))}
              aria-label="Yakınlaştırma Düzeyi"
              title="Yakınlaştırma Düzeyi"
            />
            <button
              type="button"
              className="veltro-zoom-pct-btn"
              onClick={() => onZoomChange(100)}
              title="Yakınlaştırmayı Sıfırla (%100)"
              aria-label={`Yakınlaştırma %${clampedZoom}, sıfırlamak için tıklayın`}
            >
              %{clampedZoom}
            </button>
            <button
              type="button"
              className="veltro-zoom-btn"
              onClick={() => handleStep(zoomStep)}
              disabled={clampedZoom >= maxZoom}
              title="Yakınlaştır"
              aria-label="Yakınlaştır"
            >
              <Plus size={12} strokeWidth={1.5} />
            </button>
          </div>
        ) : null}
      </div>
    </footer>
  );
}
