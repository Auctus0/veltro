import { useState } from "react";
import { Copy, Plus, Trash2 } from "lucide-react";
import type { ThemeMode } from "@veltro/ui";
import type { AspectRatio, SlideData } from "../types/presentation.ts";
import { getSlideDimensions } from "../types/presentation.ts";
import { resolveSlideEditorSurface } from "../utils/darkCanvasPreview.ts";
import { SlideElementRenderer } from "./SlideElementRenderer.tsx";

export interface SlideThumbnailsProps {
  slides: SlideData[];
  aspectRatio: AspectRatio;
  activeSlideIndex: number;
  theme: ThemeMode;
  darkCanvas: boolean;
  onSelectSlide: (index: number) => void;
  onAddSlide: () => void;
  onDuplicateSlide: (index: number) => void;
  onDeleteSlide: (index: number) => void;
  onReorderSlide: (fromIndex: number, toIndex: number) => void;
}

export function SlideThumbnails({
  slides,
  aspectRatio,
  activeSlideIndex,
  theme,
  darkCanvas,
  onSelectSlide,
  onAddSlide,
  onDuplicateSlide,
  onDeleteSlide,
  onReorderSlide,
}: SlideThumbnailsProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const dims = getSlideDimensions(aspectRatio);
  const thumbWidth = 152;
  const thumbScale = thumbWidth / dims.width;
  const thumbHeight = Math.round(dims.height * thumbScale);

  return (
    <aside className="deck-thumbs-panel" aria-label="Slaytlar">
      <div className="deck-thumbs-header">
        <span className="deck-thumbs-title">Slaytlar</span>
        <button
          type="button"
          className="deck-thumbs-add-btn"
          onClick={onAddSlide}
          title="Yeni Slayt Ekle"
          aria-label="Yeni Slayt Ekle"
        >
          <Plus size={14} />
        </button>
      </div>

      <div className="deck-thumbs-list">
        {slides.map((slide, idx) => {
          const isActive = idx === activeSlideIndex;
          const isDragOver = dropIndex === idx && dragIndex !== null && dragIndex !== idx;
          const sortedElements = [...slide.elements].sort((a, b) => a.z_index - b.z_index);
          const { backgroundColor: thumbBg, darkCanvasPreview } = resolveSlideEditorSurface(
            slide.background_color,
            theme,
            darkCanvas
          );

          return (
            <div
              key={slide.id}
              className={`deck-thumb-item${isActive ? " is-active" : ""}${
                isDragOver ? " is-drag-over" : ""
              }`}
              draggable
              onDragStart={(e) => {
                setDragIndex(idx);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", String(idx));
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (dropIndex !== idx) setDropIndex(idx);
              }}
              onDragLeave={() => {
                if (dropIndex === idx) setDropIndex(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragIndex ?? Number(e.dataTransfer.getData("text/plain"));
                if (Number.isInteger(from) && from !== idx) {
                  onReorderSlide(from, idx);
                }
                setDragIndex(null);
                setDropIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setDropIndex(null);
              }}
              onClick={() => onSelectSlide(idx)}
            >
              <div className="deck-thumb-meta">
                <span className="deck-thumb-index">{idx + 1}</span>
                {slide.transition !== "None" ? (
                  <span
                    className="deck-thumb-transition"
                    title={slide.transition === "Fade" ? "Geçiş: Solma" : "Geçiş: Kaydırma"}
                  >
                    {slide.transition === "Fade" ? "S" : "K"}
                  </span>
                ) : null}
              </div>

              <div
                className="deck-thumb-preview-box"
                style={{ width: thumbWidth, height: thumbHeight }}
              >
                <div
                  className="deck-thumb-canvas"
                  style={{
                    width: dims.width,
                    height: dims.height,
                    backgroundColor: thumbBg,
                    transform: `scale(${thumbScale})`,
                    transformOrigin: "top left",
                  }}
                >
                  {sortedElements.map((element) => (
                    <div
                      key={element.id}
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
                      <SlideElementRenderer
                        element={element}
                        darkCanvasPreview={darkCanvasPreview}
                      />
                    </div>
                  ))}
                </div>

                <div className="deck-thumb-actions">
                  <button
                    type="button"
                    className="deck-thumb-action-btn"
                    title="Slaytı Çoğalt"
                    aria-label="Slaytı Çoğalt"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicateSlide(idx);
                    }}
                  >
                    <Copy size={11} />
                  </button>
                  <button
                    type="button"
                    className="deck-thumb-action-btn is-danger"
                    title="Slaytı Sil"
                    aria-label="Slaytı Sil"
                    disabled={slides.length <= 1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSlide(idx);
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
