import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { RotateCw } from "lucide-react";
import type { ThemeMode } from "@veltro/ui";
import type { AspectRatio, SlideData, SlideElement } from "../types/presentation.ts";
import { getSlideDimensions } from "../types/presentation.ts";
import { resolveSlideEditorSurface } from "../utils/darkCanvasPreview.ts";
import { computeSnapPosition, type SnapGuide } from "../utils/snap.ts";
import { SlideElementRenderer } from "./SlideElementRenderer.tsx";

export type ElementPreviewOverride = Partial<
  Pick<SlideElement, "x" | "y" | "width" | "height" | "rotation">
>;

export interface SlideStageProps {
  slide: SlideData;
  aspectRatio: AspectRatio;
  zoom: number;
  theme: ThemeMode;
  darkCanvas: boolean;
  selectedElementIds: string[];
  editingElementId: string | null;
  onSelectElements: (ids: string[]) => void;
  onStartEditingElement: (id: string | null) => void;
  onCommitElementsPatch: (
    patches: Record<string, ElementPreviewOverride>,
    recordHistory?: boolean
  ) => void;
  onUpdateElementText: (id: string, text: string) => void;
  onUpdateTableCell: (id: string, row: number, col: number, value: string) => void;
  onContextMenuRequest: (x: number, y: number, targetElementId: string | null) => void;
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const HANDLES: ResizeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

interface MarqueeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function rectsIntersect(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return !(
    a.x + a.width < b.x ||
    a.x > b.x + b.width ||
    a.y + a.height < b.y ||
    a.y > b.y + b.height
  );
}

export function SlideStage({
  slide,
  aspectRatio,
  zoom,
  theme,
  darkCanvas,
  selectedElementIds,
  editingElementId,
  onSelectElements,
  onStartEditingElement,
  onCommitElementsPatch,
  onUpdateElementText,
  onUpdateTableCell,
  onContextMenuRequest,
}: SlideStageProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState<number>(0.85);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [rotatingDeg, setRotatingDeg] = useState<number | null>(null);
  const [liveOverrides, setLiveOverrides] = useState<Record<string, ElementPreviewOverride>>({});
  const [marqueeBox, setMarqueeBox] = useState<MarqueeBox | null>(null);
  const [editingTableCell, setEditingTableCell] = useState<{
    elementId: string;
    row: number;
    col: number;
  } | null>(null);

  // Refs for rAF-coalesced interaction updates so mousemove stays at 120 FPS
  const previewRafRef = useRef<number | null>(null);
  const pendingOverridesRef = useRef<Record<string, ElementPreviewOverride>>({});
  const pendingGuidesRef = useRef<SnapGuide[]>([]);
  const pendingRotateDegRef = useRef<number | null>(null);
  const activeCleanupRef = useRef<(() => void) | null>(null);

  const marqueeRafRef = useRef<number | null>(null);
  const pendingMarqueeRef = useRef<MarqueeBox | null>(null);
  const pendingMarqueeSelectionRef = useRef<string[] | null>(null);

  const dims = getSlideDimensions(aspectRatio);
  const { backgroundColor: editorSlideBg, darkCanvasPreview } = useMemo(
    () => resolveSlideEditorSurface(slide.background_color, theme, darkCanvas),
    [darkCanvas, slide.background_color, theme]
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

  useEffect(() => {
    return () => {
      if (previewRafRef.current !== null) {
        cancelAnimationFrame(previewRafRef.current);
      }
      if (marqueeRafRef.current !== null) {
        cancelAnimationFrame(marqueeRafRef.current);
      }
      activeCleanupRef.current?.();
    };
  }, []);

  const schedulePreviewFlush = useCallback(() => {
    if (previewRafRef.current !== null) return;
    previewRafRef.current = requestAnimationFrame(() => {
      previewRafRef.current = null;
      setLiveOverrides(pendingOverridesRef.current);
      setSnapGuides(pendingGuidesRef.current);
      setRotatingDeg(pendingRotateDegRef.current);
    });
  }, []);

  const cancelPreviewFlush = useCallback(() => {
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
  }, []);

  const selectedSet = useMemo(() => new Set(selectedElementIds), [selectedElementIds]);
  const sortedElements = useMemo(
    () => [...slide.elements].sort((a, b) => a.z_index - b.z_index),
    [slide.elements]
  );

  const startMove = (e: ReactMouseEvent, element: SlideElement) => {
    if (e.button !== 0) return;
    if (editingElementId === element.id) return;
    e.stopPropagation();

    if (editingElementId && editingElementId !== element.id) {
      onStartEditingElement(null);
    }

    let dragIds: string[];
    let narrowToSingleOnUp: string | null = null;

    if (e.shiftKey) {
      if (selectedSet.has(element.id)) {
        onSelectElements(selectedElementIds.filter((id) => id !== element.id));
        return;
      }
      dragIds = [...selectedElementIds, element.id];
      onSelectElements(dragIds);
    } else if (selectedSet.has(element.id)) {
      dragIds = selectedElementIds;
      if (selectedElementIds.length > 1) {
        narrowToSingleOnUp = element.id;
      }
    } else {
      dragIds = [element.id];
      onSelectElements(dragIds);
    }

    const dragIdSet = new Set(dragIds);
    const dragItems = slide.elements
      .filter((el) => dragIdSet.has(el.id))
      .map((el) => ({ id: el.id, x: el.x, y: el.y, width: el.width, height: el.height }));

    if (dragItems.length === 0) return;

    const minX = Math.min(...dragItems.map((it) => it.x));
    const minY = Math.min(...dragItems.map((it) => it.y));
    const maxX = Math.max(...dragItems.map((it) => it.x + it.width));
    const maxY = Math.max(...dragItems.map((it) => it.y + it.height));
    const groupW = maxX - minX;
    const groupH = maxY - minY;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let moved = false;

    pendingOverridesRef.current = {};
    pendingGuidesRef.current = [];
    pendingRotateDegRef.current = null;

    const handleMove = (moveEvt: MouseEvent) => {
      const dx = (moveEvt.clientX - startClientX) / scale;
      const dy = (moveEvt.clientY - startClientY) / scale;
      if (!moved && (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5)) {
        moved = true;
      }
      if (!moved) return;

      const rawGroupX = minX + dx;
      const rawGroupY = minY + dy;

      let snapDx: number;
      let snapDy: number;
      let nextGuides: SnapGuide[] = [];

      if (moveEvt.altKey) {
        snapDx = Math.round(dx);
        snapDy = Math.round(dy);
      } else {
        const snapped = computeSnapPosition(
          rawGroupX,
          rawGroupY,
          groupW,
          groupH,
          dragIds,
          slide.elements,
          dims.width,
          dims.height
        );
        snapDx = snapped.x - minX;
        snapDy = snapped.y - minY;
        nextGuides = snapped.guides;
      }

      const nextOverrides: Record<string, ElementPreviewOverride> = {};
      for (const item of dragItems) {
        nextOverrides[item.id] = {
          x: Math.round(item.x + snapDx),
          y: Math.round(item.y + snapDy),
        };
      }

      pendingOverridesRef.current = nextOverrides;
      pendingGuidesRef.current = nextGuides;
      schedulePreviewFlush();
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      activeCleanupRef.current = null;
    };

    const handleUp = () => {
      cleanup();
      cancelPreviewFlush();
      const finalPatches = pendingOverridesRef.current;
      pendingOverridesRef.current = {};
      pendingGuidesRef.current = [];
      setLiveOverrides({});
      setSnapGuides([]);

      if (moved && Object.keys(finalPatches).length > 0) {
        onCommitElementsPatch(finalPatches, true);
      } else if (narrowToSingleOnUp) {
        onSelectElements([narrowToSingleOnUp]);
      }
    };

    activeCleanupRef.current?.();
    activeCleanupRef.current = cleanup;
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

    pendingOverridesRef.current = {};
    pendingGuidesRef.current = [];
    pendingRotateDegRef.current = null;

    const handleMove = (moveEvt: MouseEvent) => {
      const dx = (moveEvt.clientX - startClientX) / scale;
      const dy = (moveEvt.clientY - startClientY) / scale;
      if (!resized && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) resized = true;
      if (!resized) return;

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

      pendingOverridesRef.current = {
        [element.id]: {
          x: Math.round(nextX),
          y: Math.round(nextY),
          width: Math.round(nextW),
          height: Math.round(nextH),
        },
      };
      schedulePreviewFlush();
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      activeCleanupRef.current = null;
    };

    const handleUp = () => {
      cleanup();
      cancelPreviewFlush();
      const finalPatches = pendingOverridesRef.current;
      pendingOverridesRef.current = {};
      setLiveOverrides({});
      if (resized && Object.keys(finalPatches).length > 0) {
        onCommitElementsPatch(finalPatches, true);
      }
    };

    activeCleanupRef.current?.();
    activeCleanupRef.current = cleanup;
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

    pendingOverridesRef.current = {};
    pendingGuidesRef.current = [];
    pendingRotateDegRef.current = null;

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
      pendingRotateDegRef.current = deg;
      pendingOverridesRef.current = {
        [element.id]: { rotation: deg },
      };
      schedulePreviewFlush();
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      activeCleanupRef.current = null;
    };

    const handleUp = () => {
      cleanup();
      cancelPreviewFlush();
      const finalPatches = pendingOverridesRef.current;
      pendingOverridesRef.current = {};
      pendingRotateDegRef.current = null;
      setLiveOverrides({});
      setRotatingDeg(null);
      if (rotated && Object.keys(finalPatches).length > 0) {
        onCommitElementsPatch(finalPatches, true);
      }
    };

    activeCleanupRef.current?.();
    activeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const startMarqueeSelection = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    onStartEditingElement(null);
    setEditingTableCell(null);

    const canvas = canvasRef.current;
    if (!canvas) {
      if (!e.shiftKey) onSelectElements([]);
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = (startClientX - rect.left) / scale;
    const startY = (startClientY - rect.top) / scale;
    const baseSelection = e.shiftKey ? selectedElementIds : [];
    let dragged = false;

    const flushMarquee = () => {
      marqueeRafRef.current = null;
      setMarqueeBox(pendingMarqueeRef.current);
      if (pendingMarqueeSelectionRef.current) {
        onSelectElements(pendingMarqueeSelectionRef.current);
      }
    };

    const handleMove = (moveEvt: MouseEvent) => {
      if (!dragged) {
        if (
          Math.hypot(moveEvt.clientX - startClientX, moveEvt.clientY - startClientY) < 4
        ) {
          return;
        }
        dragged = true;
      }

      const currX = (moveEvt.clientX - rect.left) / scale;
      const currY = (moveEvt.clientY - rect.top) / scale;
      const box: MarqueeBox = {
        x: Math.min(startX, currX),
        y: Math.min(startY, currY),
        width: Math.abs(currX - startX),
        height: Math.abs(currY - startY),
      };

      const hitIds = slide.elements
        .filter((el) => rectsIntersect(el, box))
        .map((el) => el.id);

      const merged =
        baseSelection.length > 0
          ? Array.from(new Set([...baseSelection, ...hitIds]))
          : hitIds;

      pendingMarqueeRef.current = box;
      pendingMarqueeSelectionRef.current = merged;

      if (marqueeRafRef.current === null) {
        marqueeRafRef.current = requestAnimationFrame(flushMarquee);
      }
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      activeCleanupRef.current = null;
    };

    const handleUp = () => {
      cleanup();
      if (marqueeRafRef.current !== null) {
        cancelAnimationFrame(marqueeRafRef.current);
        marqueeRafRef.current = null;
      }
      pendingMarqueeRef.current = null;
      const finalSel = pendingMarqueeSelectionRef.current;
      pendingMarqueeSelectionRef.current = null;
      setMarqueeBox(null);

      if (dragged && finalSel) {
        onSelectElements(finalSel);
      } else if (!dragged && !e.shiftKey) {
        onSelectElements([]);
      }
    };

    activeCleanupRef.current?.();
    activeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const singleSelection = selectedElementIds.length === 1;

  return (
    <div
      ref={viewportRef}
      className="deck-stage-viewport"
      onMouseDown={startMarqueeSelection}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenuRequest(e.clientX, e.clientY, null);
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
            const override = liveOverrides[element.id];
            const x = override?.x ?? element.x;
            const y = override?.y ?? element.y;
            const width = override?.width ?? element.width;
            const height = override?.height ?? element.height;
            const rotation = override?.rotation ?? element.rotation;

            // Keep element object identity unchanged during move/rotate so memoized renderer skips work
            const renderElement =
              override && (override.width !== undefined || override.height !== undefined)
                ? { ...element, width, height }
                : element;

            const isSelected = selectedSet.has(element.id);
            const isEditing = editingElementId === element.id;

            return (
              <div
                key={element.id}
                className={`deck-element-box${isSelected ? " is-selected" : ""}${
                  isEditing ? " is-editing" : ""
                }`}
                style={{
                  left: x,
                  top: y,
                  width,
                  height,
                  transform: rotation ? `rotate(${rotation}deg)` : undefined,
                  zIndex: element.z_index,
                }}
                onMouseDown={(e) => startMove(e, element)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onContextMenuRequest(e.clientX, e.clientY, element.id);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if ("TextBox" in element.kind || "Shape" in element.kind) {
                    onSelectElements([element.id]);
                    onStartEditingElement(element.id);
                  }
                }}
              >
                <SlideElementRenderer
                  element={renderElement}
                  interactive
                  darkCanvasPreview={darkCanvasPreview}
                  surfaceBg={editorSlideBg}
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
                    onSelectElements([element.id]);
                    onStartEditingElement(element.id);
                    setEditingTableCell({ elementId: element.id, row, col });
                  }}
                  onTableCellChange={(row, col, value) =>
                    onUpdateTableCell(element.id, row, col, value)
                  }
                />

                {isSelected && singleSelection && !isEditing ? (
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

          {marqueeBox ? (
            <div
              className="deck-marquee-box"
              style={{
                left: marqueeBox.x,
                top: marqueeBox.y,
                width: marqueeBox.width,
                height: marqueeBox.height,
              }}
            />
          ) : null}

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
