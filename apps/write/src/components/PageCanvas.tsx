import { useEffect, useRef, useState } from "react";
import { EditorContent, type Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import {
  PAGE_GAP_PX,
  paginationPluginKey,
  updatePaginationMetrics,
} from "../editor/extensions.ts";
import { getPageDimensionsMm, type PageSetup } from "../types/document.ts";
import { MM_TO_PX, Ruler } from "./Ruler.tsx";
import type { ContextMenuState } from "./WriteContextMenu.tsx";

interface PageCanvasProps {
  editor: Editor | null;
  pageSetup: PageSetup;
  headerText: string;
  footerText: string;
  showPageNumbers: boolean;
  onHeaderTextChange: (value: string) => void;
  onFooterTextChange: (value: string) => void;
  zoom: number;
  showRuler: boolean;
  onPaginationChange?: (info: { pageCount: number; currentPage: number }) => void;
  onContextMenuOpen?: (pos: ContextMenuState) => void;
  viewportRef?: React.RefObject<HTMLDivElement | null>;
}

export function PageCanvas({
  editor,
  pageSetup,
  headerText,
  footerText,
  showPageNumbers,
  onHeaderTextChange,
  onFooterTextChange,
  zoom,
  showRuler,
  onPaginationChange,
  onContextMenuOpen,
  viewportRef,
}: PageCanvasProps) {
  const { widthMm, heightMm } = getPageDimensionsMm(pageSetup);
  const scale = zoom / 100;

  const widthPx = widthMm * MM_TO_PX;
  const heightPx = heightMm * MM_TO_PX;

  const padTopPx = Math.max(24, pageSetup.margin_top_mm * MM_TO_PX);
  const padBottomPx = Math.max(24, pageSetup.margin_bottom_mm * MM_TO_PX);
  const padLeftPx = Math.max(20, pageSetup.margin_left_mm * MM_TO_PX);
  const padRightPx = Math.max(20, pageSetup.margin_right_mm * MM_TO_PX);
  const usableH = Math.max(120, heightPx - padTopPx - padBottomPx);

  const [pageCount, setPageCount] = useState<number>(1);
  const stackRef = useRef<HTMLDivElement>(null);
  const lastReportedRef = useRef<{ pageCount: number; currentPage: number }>({
    pageCount: 1,
    currentPage: 1,
  });

  // Sync page metrics into ProseMirror PaginationExtension
  useEffect(() => {
    if (!editor) return;
    updatePaginationMetrics(editor, {
      widthPx,
      heightPx,
      padTopPx,
      padBottomPx,
      padLeftPx,
      padRightPx,
      headerText,
      footerText,
      showPageNumbers,
    });
  }, [
    editor,
    widthPx,
    heightPx,
    padTopPx,
    padBottomPx,
    padLeftPx,
    padRightPx,
    headerText,
    footerText,
    showPageNumbers,
  ]);

  // Track live pageCount and currentPage from cursor DOM Y relative to page tops
  useEffect(() => {
    if (!editor) return;

    const syncPaginationInfo = () => {
      const pState = paginationPluginKey.getState(editor.state);
      const nextPageCount = Math.max(1, pState?.pageCount ?? 1);

      let nextCurrentPage = 1;
      const stackEl = stackRef.current;
      if (stackEl && editor.view.dom.isConnected) {
        try {
          const coords = editor.view.coordsAtPos(editor.state.selection.head);
          const stackRect = stackEl.getBoundingClientRect();
          const actualScale =
            stackEl.offsetWidth > 0 ? stackRect.width / stackEl.offsetWidth : scale;
          const cursorY = ((coords.top + coords.bottom) / 2 - stackRect.top) / (actualScale || 1);
          const pageStride = heightPx + PAGE_GAP_PX;
          const pageIdx = Math.floor(Math.max(0, cursorY) / pageStride);
          nextCurrentPage = Math.min(nextPageCount, Math.max(1, pageIdx + 1));
        } catch {
          nextCurrentPage = 1;
        }
      }

      setPageCount((prev) => (prev === nextPageCount ? prev : nextPageCount));

      if (
        lastReportedRef.current.pageCount !== nextPageCount ||
        lastReportedRef.current.currentPage !== nextCurrentPage
      ) {
        lastReportedRef.current = {
          pageCount: nextPageCount,
          currentPage: nextCurrentPage,
        };
        onPaginationChange?.({
          pageCount: nextPageCount,
          currentPage: nextCurrentPage,
        });
      }
    };

    syncPaginationInfo();
    editor.on("transaction", syncPaginationInfo);
    editor.on("selectionUpdate", syncPaginationInfo);
    return () => {
      editor.off("transaction", syncPaginationInfo);
      editor.off("selectionUpdate", syncPaginationInfo);
    };
  }, [editor, heightPx, scale, onPaginationChange]);

  const totalHeightPx = pageCount * heightPx + (pageCount - 1) * PAGE_GAP_PX;
  const scaledWidth = widthPx * scale;
  const scaledHeight = totalHeightPx * scale;
  const bodyMinHeight = (pageCount - 1) * (heightPx + PAGE_GAP_PX) + usableH;

  return (
    <div ref={viewportRef} className="write-canvas-viewport">
      <div className="write-canvas-stage">
        {showRuler ? (
          <div className="write-top-ruler-row">
            <div className="write-ruler-corner" aria-hidden="true" />
            <Ruler
              orientation="horizontal"
              lengthMm={widthMm}
              marginStartMm={pageSetup.margin_left_mm}
              marginEndMm={pageSetup.margin_right_mm}
              scale={scale}
            />
          </div>
        ) : null}

        <div className="write-page-row">
          {showRuler ? (
            <Ruler
              orientation="vertical"
              lengthMm={heightMm}
              marginStartMm={pageSetup.margin_top_mm}
              marginEndMm={pageSetup.margin_bottom_mm}
              scale={scale}
            />
          ) : null}

          <div
            className="write-sheet-scale-frame"
            style={{
              width: `${scaledWidth}px`,
              minHeight: `${scaledHeight}px`,
            }}
          >
            <div
              ref={stackRef}
              className="write-sheet write-page-stack"
              style={{
                width: `${widthPx}px`,
                minHeight: `${totalHeightPx}px`,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
            >
              {/* Stacked Paper Cards (1..N) */}
              <div className="write-page-cards" aria-hidden="true">
                {Array.from({ length: pageCount }).map((_, idx) => (
                  <div
                    key={idx}
                    className="write-page-card"
                    style={{
                      width: `${widthPx}px`,
                      height: `${heightPx}px`,
                    }}
                  />
                ))}
              </div>

              {/* İlk Sayfa Üstbilgi Alanı */}
              <div
                className="write-sheet-header"
                style={{
                  height: `${padTopPx}px`,
                  paddingLeft: `${padLeftPx}px`,
                  paddingRight: `${padRightPx}px`,
                }}
              >
                <input
                  type="text"
                  className="write-hf-input"
                  value={headerText}
                  onChange={(e) => onHeaderTextChange(e.target.value)}
                  placeholder="Üstbilgi..."
                  aria-label="Üstbilgi metni"
                />
              </div>

              {/* Sürekli Zengin Metin Düzenleyici Katmanı */}
              <div
                className="write-sheet-body"
                style={{
                  paddingLeft: `${padLeftPx}px`,
                  paddingRight: `${padRightPx}px`,
                  minHeight: `${bodyMinHeight}px`,
                }}
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget && editor && !editor.isFocused) {
                    editor.commands.focus("end");
                  }
                }}
                onClick={(e) => {
                  if (!(e.ctrlKey || e.metaKey)) return;
                  const anchor = (e.target as HTMLElement | null)?.closest("a.veltro-link");
                  const href = anchor?.getAttribute("href");
                  if (href && !/^javascript:/i.test(href)) {
                    e.preventDefault();
                    window.open(href, "_blank", "noopener,noreferrer");
                  }
                }}
                onContextMenu={(e) => {
                  if (!editor || !onContextMenuOpen) return;
                  e.preventDefault();
                  if (editor.state.selection.empty) {
                    const hit = editor.view.posAtCoords({
                      left: e.clientX,
                      top: e.clientY,
                    });
                    if (hit && hit.pos >= 0 && hit.pos <= editor.state.doc.content.size) {
                      const tr = editor.state.tr.setSelection(
                        TextSelection.near(editor.state.doc.resolve(hit.pos))
                      );
                      editor.view.dispatch(tr);
                    }
                  }
                  onContextMenuOpen({ x: e.clientX, y: e.clientY });
                }}
              >
                <EditorContent editor={editor} className="write-tiptap-root" />
              </div>

              {/* Son Sayfa Altbilgi ve Sayfa Numarası Alanı */}
              <div
                className="write-sheet-footer"
                style={{
                  height: `${padBottomPx}px`,
                  paddingLeft: `${padLeftPx}px`,
                  paddingRight: `${padRightPx}px`,
                }}
              >
                <input
                  type="text"
                  className="write-hf-input"
                  value={footerText}
                  onChange={(e) => onFooterTextChange(e.target.value)}
                  placeholder="Altbilgi..."
                  aria-label="Altbilgi metni"
                />
                {showPageNumbers ? (
                  <span className="write-page-number-badge" aria-label="Sayfa Numarası">
                    Sayfa {pageCount} / {pageCount}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
