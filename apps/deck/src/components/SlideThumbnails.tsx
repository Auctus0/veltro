import { memo, useCallback, useMemo, useRef, useState } from "react";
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

interface SlideThumbnailItemProps {
  slide: SlideData;
  index: number;
  isActive: boolean;
  isDragOver: boolean;
  canDelete: boolean;
  thumbWidth: number;
  thumbHeight: number;
  thumbScale: number;
  dimsWidth: number;
  dimsHeight: number;
  theme: ThemeMode;
  darkCanvas: boolean;
  onSelectSlide: (index: number) => void;
  onDuplicateSlide: (index: number) => void;
  onDeleteSlide: (index: number) => void;
  onDragStartItem: (index: number) => void;
  onDragOverItem: (index: number) => void;
  onDragLeaveItem: (index: number) => void;
  onDropItem: (index: number, fallbackFrom: number | null) => void;
  onDragEndItem: () => void;
}

const SlideThumbnailItem = memo(function SlideThumbnailItem({
  slide,
  index,
  isActive,
  isDragOver,
  canDelete,
  thumbWidth,
  thumbHeight,
  thumbScale,
  dimsWidth,
  dimsHeight,
  theme,
  darkCanvas,
  onSelectSlide,
  onDuplicateSlide,
  onDeleteSlide,
  onDragStartItem,
  onDragOverItem,
  onDragLeaveItem,
  onDropItem,
  onDragEndItem,
}: SlideThumbnailItemProps) {
  const sortedElements = useMemo(
    () => [...slide.elements].sort((a, b) => a.z_index - b.z_index),
    [slide.elements]
  );

  const { backgroundColor: thumbBg, darkCanvasPreview } = useMemo(
    () => resolveSlideEditorSurface(slide.background_color, theme, darkCanvas),
    [darkCanvas, slide.background_color, theme]
  );

  return (
    <div
      className={`deck-thumb-item${isActive ? " is-active" : ""}${
        isDragOver ? " is-drag-over" : ""
      }`}
      draggable
      onDragStart={(e) => {
        onDragStartItem(index);
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(index));
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onDragOverItem(index);
      }}
      onDragLeave={() => onDragLeaveItem(index)}
      onDrop={(e) => {
        e.preventDefault();
        const raw = e.dataTransfer.getData("text/plain");
        const parsed = raw !== "" ? Number(raw) : null;
        onDropItem(index, parsed);
      }}
      onDragEnd={onDragEndItem}
      onClick={() => onSelectSlide(index)}
    >
      <div className="deck-thumb-meta">
        <span className="deck-thumb-index">{index + 1}</span>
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
            width: dimsWidth,
            height: dimsHeight,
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
                surfaceBg={thumbBg}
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
              onDuplicateSlide(index);
            }}
          >
            <Copy size={11} />
          </button>
          <button
            type="button"
            className="deck-thumb-action-btn is-danger"
            title="Slaytı Sil"
            aria-label="Slaytı Sil"
            disabled={!canDelete}
            onClick={(e) => {
              e.stopPropagation();
              onDeleteSlide(index);
            }}
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>
    </div>
  );
});

export const SlideThumbnails = memo(function SlideThumbnails({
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
  const dragIndexRef = useRef<number | null>(null);
  const dropIndexRef = useRef<number | null>(null);

  const dims = getSlideDimensions(aspectRatio);
  const thumbWidth = 152;
  const thumbScale = thumbWidth / dims.width;
  const thumbHeight = Math.round(dims.height * thumbScale);
  const canDelete = slides.length > 1;

  const handleDragStartItem = useCallback((idx: number) => {
    dragIndexRef.current = idx;
    setDragIndex(idx);
  }, []);

  const handleDragOverItem = useCallback((idx: number) => {
    if (dropIndexRef.current !== idx) {
      dropIndexRef.current = idx;
      setDropIndex(idx);
    }
  }, []);

  const handleDragLeaveItem = useCallback((idx: number) => {
    if (dropIndexRef.current === idx) {
      dropIndexRef.current = null;
      setDropIndex(null);
    }
  }, []);

  const handleDropItem = useCallback(
    (idx: number, fallbackFrom: number | null) => {
      const from = dragIndexRef.current ?? fallbackFrom;
      if (from !== null && Number.isInteger(from) && from !== idx) {
        onReorderSlide(from, idx);
      }
      dragIndexRef.current = null;
      dropIndexRef.current = null;
      setDragIndex(null);
      setDropIndex(null);
    },
    [onReorderSlide]
  );

  const handleDragEndItem = useCallback(() => {
    dragIndexRef.current = null;
    dropIndexRef.current = null;
    setDragIndex(null);
    setDropIndex(null);
  }, []);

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
        {slides.map((slide, idx) => (
          <SlideThumbnailItem
            key={slide.id}
            slide={slide}
            index={idx}
            isActive={idx === activeSlideIndex}
            isDragOver={dropIndex === idx && dragIndex !== null && dragIndex !== idx}
            canDelete={canDelete}
            thumbWidth={thumbWidth}
            thumbHeight={thumbHeight}
            thumbScale={thumbScale}
            dimsWidth={dims.width}
            dimsHeight={dims.height}
            theme={theme}
            darkCanvas={darkCanvas}
            onSelectSlide={onSelectSlide}
            onDuplicateSlide={onDuplicateSlide}
            onDeleteSlide={onDeleteSlide}
            onDragStartItem={handleDragStartItem}
            onDragOverItem={handleDragOverItem}
            onDragLeaveItem={handleDragLeaveItem}
            onDropItem={handleDropItem}
            onDragEndItem={handleDragEndItem}
          />
        ))}
      </div>
    </aside>
  );
});
