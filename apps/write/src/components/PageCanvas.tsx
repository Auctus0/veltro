import { EditorContent, type Editor } from "@tiptap/react";
import { getPageDimensionsMm, type PageSetup } from "../types/document.ts";
import { MM_TO_PX, Ruler } from "./Ruler.tsx";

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
}: PageCanvasProps) {
  const { widthMm, heightMm } = getPageDimensionsMm(pageSetup);
  const scale = zoom / 100;

  const widthPx = widthMm * MM_TO_PX;
  const heightPx = heightMm * MM_TO_PX;

  const padTopPx = Math.max(24, pageSetup.margin_top_mm * MM_TO_PX);
  const padBottomPx = Math.max(24, pageSetup.margin_bottom_mm * MM_TO_PX);
  const padLeftPx = Math.max(20, pageSetup.margin_left_mm * MM_TO_PX);
  const padRightPx = Math.max(20, pageSetup.margin_right_mm * MM_TO_PX);

  const scaledWidth = widthPx * scale;
  const scaledHeight = heightPx * scale;

  return (
    <div className="write-canvas-viewport">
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
              className="write-sheet"
              style={{
                width: `${widthPx}px`,
                minHeight: `${heightPx}px`,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
            >
              {/* Üstbilgi Alanı */}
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

              {/* Ana Zengin Metin Düzenleyici */}
              <div
                className="write-sheet-body"
                style={{
                  paddingLeft: `${padLeftPx}px`,
                  paddingRight: `${padRightPx}px`,
                  minHeight: `${Math.max(120, heightPx - padTopPx - padBottomPx)}px`,
                }}
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget && editor && !editor.isFocused) {
                    editor.commands.focus("end");
                  }
                }}
              >
                <EditorContent editor={editor} className="write-tiptap-root" />
              </div>

              {/* Altbilgi ve Sayfa Numarası Alanı */}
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
                    Sayfa 1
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
