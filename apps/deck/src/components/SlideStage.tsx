import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { RotateCw } from "lucide-react";
import type { ThemeMode } from "@veltro/ui";
import type { AspectRatio, SlideData, SlideElement } from "../types/presentation.ts";
import { getSlideDimensions } from "../types/presentation.ts";
import { resolveSlideEditorSurface } from "../utils/darkCanvasPreview.ts";
import { computeSnapPosition, type SnapGuide } from "../utils/snap.ts";
import { SlideElementRenderer } from "./SlideElementRenderer.tsx";

export interface SlideStageProps {
  slide: SlideData;
  aspectRatio: AspectRatio;
  zoom: number;
  theme: ThemeMode;
  darkCanvas: boolean;
  selectedElementId: string | null;
  editingElementId: string | null;
  onSelectElement: (id: string | null) => void;
  onStartEditingElement: (id: string | null) => void;
  onUpdateElement: (id: string, patch: Partial<SlideElement>, commitHistory?: boolean) => void;
  onUpdateElementText: (id: string, text: string) => void;
  onUpdateTableCell: (id: string, row: number, col: number, value: string) => void;
  onCommitHistory: () => void;
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const HANDLES: ResizeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function SlideStage({
  slide,
  aspectRatio,
  zoom,
  theme,
  darkCanvas,
  selectedElementId,
  editingElementId,
  onSelectElement,
  onStartEditingElement,
  onUpdateElement,
  onUpdateElementText,
  onUpdateTableCell,
  onCommitHistory,
}: SlideStageProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState<number>(0.85);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [rotatingDeg, setRotatingDeg] = useState<number | null>(null);
  const [editingTableCell, setEditingTableCell] = useState<{
    elementId: string;
    row: number;
    col: number;
  } | null>(null);

  const dims = getSlideDimensions(aspectRatio);
  const { backgroundColor: editorSlideBg, darkCanvasPreview } = resolveSlideEditorSurface(
    slide.background_color,
    theme,
    darkCanvas
  );
  const scale = fitScale * (zoom / 100);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateFit = () => {
      const padX = 56;
      const padY = 48;
      const availW = Math.max(240, el.clientWidth - padX);
      const availH = Math.max(180, el.clientHeight - padY);
      const nextFit = Math.min(availW / dims.width, availH / dims.height, 1.15);
      setFitScale(Math.max(0.25, nextFit));
    };

    updateFit();
    const observer = new ResizeObserver(updateFit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [dims.height, dims.width]);

  useEffect(() => {
    if (!editingElementId) {
      setEditingTableCell(null);
    }
  }, [editingElementId]);

  const sortedElements = [...slide.elements].sort((a, b) => a.z_index - b.z_index);

  const startMove = (e: ReactMouseEvent, element: SlideElement) => {
    if (e.button !== 0) return;
    if (editingElementId === element.id) return;
    e.stopPropagation();

    onSelectElement(element.id);
    if (editingElementId && editingElementId !== element.id) {
      onStartEditingElement(null);
    }

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = element.x;
    const origY = element.y;
    let moved = false;

    const handleMove = (moveEvt: MouseEvent) => {
      const dx = (moveEvt.clientX - startClientX) / scale;
      const dy = (moveEvt.clientY - startClientY) / scale;
      if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) {
        moved = true;
      }
      if (!moved) return;

      const rawX = origX + dx;
      const rawY = origY + dy;

      if (moveEvt.altKey) {
        setSnapGuides([]);
        onUpdateElement(
          element.id,
          { x: Math.round(rawX), y: Math.round(rawY) },
          false
        );
      } else {
        const snapped = computeSnapPosition(
          rawX,
          rawY,
          element.width,
          element.height,
          element.id,
          slide.elements,
          dims.width,
          dims.height
        );
        setSnapGuides(snapped.guides);
        onUpdateElement(element.id, { x: snapped.x, y: snapped.y }, false);
      }
    };

    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      setSnapGuides([]);
      if (moved) {
        onCommitHistory();
      }
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const startResize = (
    e: ReactMouseEvent,
    element: SlideElement,
    handle: ResizeHandle
  ) => {
    e.stopPropagation();
    e.preventDefault();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = element.x;
    const origY = element.y;
    const origW = element.width;
    const origH = element.height;
    const minSize = 20;
    let resized = false;

    const handleMove = (moveEvt: MouseEvent) => {
      const dx = (moveEvt.clientX - startClientX) / scale;
      const dy = (moveEvt.clientY - startClientY) / scale;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) resized = true;

      let nextX = origX;
      let nextY = origY;
      let nextW = origW;
      let nextH = origH;

      if (handle.includes("e")) {
        nextW = Math.max(minSize, origW + dx);
      }
      if (handle.includes("s")) {
        nextH = Math.max(minSize, origH + dy);
      }
      if (handle.includes("w")) {
        const clampedDx = Math.min(dx, origW - minSize);
        nextX = origX + clampedDx;
        nextW = origW - clampedDx;
      }
      if (handle.includes("n")) {
        const clampedDy = Math.min(dy, origH - minSize);
        nextY = origY + clampedDy;
        nextH = origH - clampedDy;
      }

      onUpdateElement(
        element.id,
        {
          x: Math.round(nextX),
          y: Math.round(nextY),
          width: Math.round(nextW),
          height: Math.round(nextH),
        },
        false
      );
    };

    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      if (resized) onCommitHistory();
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const startRotate = (e: ReactMouseEvent, element: SlideElement) => {
    e.stopPropagation();
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const centerX = rect.left + (element.x + element.width / 2) * scale;
    const centerY = rect.top + (element.y + element.height / 2) * scale;
    let rotated = false;

    const handleMove = (moveEvt: MouseEvent) => {
      rotated = true;
      const angleRad = Math.atan2(moveEvt.clientY - centerY, moveEvt.clientX - centerX);
      let deg = (angleRad * 180) / Math.PI + 90;
      deg = ((deg % 360) + 360) % 360;
      if (moveEvt.shiftKey) {
        deg = Math.round(deg / 15) * 15;
      } else {
        deg = Math.round(deg);
      }
      setRotatingDeg(deg);
      onUpdateElement(element.id, { rotation: deg }, false);
    };

    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      setRotatingDeg(null);
      if (rotated) onCommitHistory();
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  return (
    <div
      ref={viewportRef}
      className="deck-stage-viewport"
      onMouseDown={() => {
        onSelectElement(null);
        onStartEditingElement(null);
        setEditingTableCell(null);
      }}
    >
      <div
        className="deck-stage-frame"
        style={{
          width: dims.width * scale,
          height: dims.height * scale,
        }}
      >
        <div
          ref={canvasRef}
          className="deck-slide-canvas"
          style={{
            width: dims.width,
            height: dims.height,
            backgroundColor: editorSlideBg,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        >
          {sortedElements.map((element) => {
            const isSelected = selectedElementId === element.id;
            const isEditing = editingElementId === element.id;

            return (
              <div
                key={element.id}
                className={`deck-element-box${isSelected ? " is-selected" : ""}${
                  isEditing ? " is-editing" : ""
                }`}
                style={{
                  left: element.x,
                  top: element.y,
                  width: element.width,
                  height: element.height,
                  transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
                  zIndex: element.z_index,
                }}
                onMouseDown={(e) => startMove(e, element)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if ("TextBox" in element.kind || "Shape" in element.kind) {
                    onSelectElement(element.id);
                    onStartEditingElement(element.id);
                  }
                }}
              >
                <SlideElementRenderer
                  element={element}
                  interactive
                  darkCanvasPreview={darkCanvasPreview}
                  isEditingText={isEditing}
                  editingTableCell={
                    editingTableCell?.elementId === element.id
                      ? { row: editingTableCell.row, col: editingTableCell.col }
                      : null
                  }
                  onTextChange={(nextText) => onUpdateElementText(element.id, nextText)}
                  onFinishEditing={() => {
                    onStartEditingElement(null);
                    setEditingTableCell(null);
                  }}
                  onStartTableCellEdit={(row, col) => {
                    onSelectElement(element.id);
                    onStartEditingElement(element.id);
                    setEditingTableCell({ elementId: element.id, row, col });
                  }}
                  onTableCellChange={(row, col, value) =>
                    onUpdateTableCell(element.id, row, col, value)
                  }
                />

                {isSelected && !isEditing ? (
                  <>
                    <div
                      className="deck-rotate-stem"
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      className="deck-rotate-handle"
                      onMouseDown={(e) => startRotate(e, element)}
                      title="Döndür (15° için Shift)"
                      aria-label="Öğeyi Döndür"
                    >
                      <RotateCw size={11} />
                    </button>

                    {rotatingDeg !== null ? (
                      <div className="deck-rotate-badge">{rotatingDeg}°</div>
                    ) : null}

                    {HANDLES.map((handle) => (
                      <div
                        key={handle}
                        className={`deck-resize-handle deck-resize-handle--${handle}`}
                        onMouseDown={(e) => startResize(e, element, handle)}
                      />
                    ))}
                  </>
                ) : null}
              </div>
            );
          })}

          {/* Magnetic Smart Alignment Snap Guides */}
          {snapGuides.map((guide, idx) =>
            guide.orientation === "vertical" ? (
              <div
                key={`v-${idx}`}
                className="deck-snap-guide deck-snap-guide--vertical"
                style={{
                  left: guide.position,
                  top: guide.start,
                  height: Math.max(1, guide.end - guide.start),
                }}
              />
            ) : (
              <div
                key={`h-${idx}`}
                className="deck-snap-guide deck-snap-guide--horizontal"
                style={{
                  top: guide.position,
                  left: guide.start,
                  width: Math.max(1, guide.end - guide.start),
                }}
              />
            )
          )}
        </div>
      </div>
    </div>
  );
}
