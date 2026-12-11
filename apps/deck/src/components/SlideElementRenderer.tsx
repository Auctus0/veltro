import { memo, useEffect, useRef, type CSSProperties } from "react";
import { mapTextForDarkCanvas } from "@veltro/ui";
import type { SlideElement, SlideTextStyle, TextAlign } from "../types/presentation.ts";
import {
  resolveDarkPreviewBorderColor,
  resolveDarkPreviewFillColor,
  resolveDarkPreviewTextColor,
} from "../utils/darkCanvasPreview.ts";

export interface SlideElementRendererProps {
  element: SlideElement;
  interactive?: boolean;
  darkCanvasPreview?: boolean;
  surfaceBg?: string;
  isEditingText?: boolean;
  editingTableCell?: { row: number; col: number } | null;
  onTextChange?: (nextText: string) => void;
  onFinishEditing?: () => void;
  onStartTableCellEdit?: (row: number, col: number) => void;
  onTableCellChange?: (row: number, col: number, value: string) => void;
}

function alignToCss(align: TextAlign): CSSProperties["textAlign"] {
  switch (align) {
    case "Center":
      return "center";
    case "Right":
      return "right";
    case "Justify":
      return "justify";
    default:
      return "left";
  }
}

function buildTextCss(
  style: SlideTextStyle,
  darkCanvasPreview: boolean,
  effectiveBg: string
): CSSProperties {
  return {
    fontFamily: style.font_family ?? "Segoe UI",
    fontSize: `${style.font_size_pt ?? 18}px`,
    fontWeight: style.bold ? 700 : 400,
    fontStyle: style.italic ? "italic" : "normal",
    textDecoration: style.underline ? "underline" : "none",
    color: resolveDarkPreviewTextColor(style.color, darkCanvasPreview, effectiveBg),
    textAlign: alignToCss(style.align),
    lineHeight: 1.3,
  };
}

export const SlideElementRenderer = memo(function SlideElementRenderer({
  element,
  interactive = false,
  darkCanvasPreview = false,
  surfaceBg = "#1B1D24",
  isEditingText = false,
  editingTableCell = null,
  onTextChange,
  onFinishEditing,
  onStartTableCellEdit,
  onTableCellChange,
}: SlideElementRendererProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isEditingText && textareaRef.current) {
      const el = textareaRef.current;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [isEditingText]);

  const { kind } = element;

  if ("TextBox" in kind) {
    const { text, text_style, fill, stroke } = kind.TextBox;
    const displayFill = resolveDarkPreviewFillColor(fill, darkCanvasPreview, surfaceBg);
    const displayStroke = resolveDarkPreviewBorderColor(stroke, darkCanvasPreview, surfaceBg);
    const effectiveBg = displayFill ?? surfaceBg;
    const textCss = buildTextCss(text_style, darkCanvasPreview, effectiveBg);

    return (
      <div
        className="deck-el-textbox"
        style={{
          backgroundColor: displayFill ?? "transparent",
          border: displayStroke ? `1.5px solid ${displayStroke}` : "none",
        }}
      >
        {interactive && isEditingText ? (
          <textarea
            ref={textareaRef}
            className="deck-el-textarea"
            style={textCss}
            value={text}
            onChange={(e) => onTextChange?.(e.target.value)}
            onBlur={() => onFinishEditing?.()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                onFinishEditing?.();
              }
            }}
            onMouseDown={(e) => e.stopPropagation()}
          />
        ) : (
          <div className="deck-el-text-display" style={textCss}>
            {text || (interactive ? "Metin ekleyin" : "")}
          </div>
        )}
      </div>
    );
  }

  if ("Shape" in kind) {
    const { shape_kind, fill, stroke, stroke_width, text, text_style } = kind.Shape;
    const w = Math.max(1, element.width);
    const h = Math.max(1, element.height);
    const sw = stroke ? Math.max(1, stroke_width || 1.5) : 0;
    const pad = sw / 2;
    const displayFill = resolveDarkPreviewFillColor(fill, darkCanvasPreview, surfaceBg);
    const displayStroke = resolveDarkPreviewBorderColor(stroke, darkCanvasPreview, surfaceBg);
    const effectiveBg = displayFill ?? surfaceBg;
    const textCss = buildTextCss(text_style, darkCanvasPreview, effectiveBg);
    const fillAttr = displayFill ?? "none";
    const strokeAttr = displayStroke ?? "none";

    return (
      <div className="deck-el-shape">
        <svg
          className="deck-el-shape-svg"
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {shape_kind === "Rect" ? (
            <rect
              x={pad}
              y={pad}
              width={Math.max(1, w - sw)}
              height={Math.max(1, h - sw)}
              fill={fillAttr}
              stroke={strokeAttr}
              strokeWidth={sw}
            />
          ) : null}

          {shape_kind === "RoundedRect" ? (
            <rect
              x={pad}
              y={pad}
              width={Math.max(1, w - sw)}
              height={Math.max(1, h - sw)}
              rx={Math.min(22, Math.max(4, Math.min(w, h) * 0.14))}
              fill={fillAttr}
              stroke={strokeAttr}
              strokeWidth={sw}
            />
          ) : null}

          {shape_kind === "Ellipse" ? (
            <ellipse
              cx={w / 2}
              cy={h / 2}
              rx={Math.max(1, w / 2 - pad)}
              ry={Math.max(1, h / 2 - pad)}
              fill={fillAttr}
              stroke={strokeAttr}
              strokeWidth={sw}
            />
          ) : null}

          {shape_kind === "Triangle" ? (
            <polygon
              points={`${w / 2},${pad} ${w - pad},${h - pad} ${pad},${h - pad}`}
              fill={fillAttr}
              stroke={strokeAttr}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
          ) : null}

          {shape_kind === "Arrow" ? (
            <polygon
              points={`${pad},${h * 0.3} ${w * 0.62},${h * 0.3} ${w * 0.62},${pad} ${w - pad},${
                h * 0.5
              } ${w * 0.62},${h - pad} ${w * 0.62},${h * 0.7} ${pad},${h * 0.7}`}
              fill={fillAttr}
              stroke={strokeAttr}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
          ) : null}

          {shape_kind === "Line" ? (
            <line
              x1={pad}
              y1={h / 2}
              x2={w - pad}
              y2={h / 2}
              stroke={displayStroke ?? displayFill ?? (darkCanvasPreview ? "#E2E4E9" : "#1E293B")}
              strokeWidth={Math.max(2, stroke_width || 2)}
              strokeLinecap="round"
            />
          ) : null}
        </svg>

        {shape_kind !== "Line" ? (
          <div className="deck-el-shape-text">
            {interactive && isEditingText ? (
              <textarea
                ref={textareaRef}
                className="deck-el-textarea deck-el-textarea--centered"
                style={textCss}
                value={text}
                onChange={(e) => onTextChange?.(e.target.value)}
                onBlur={() => onFinishEditing?.()}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    onFinishEditing?.();
                  }
                }}
                onMouseDown={(e) => e.stopPropagation()}
              />
            ) : text ? (
              <div className="deck-el-text-display deck-el-text-display--centered" style={textCss}>
                {text}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  if ("Image" in kind) {
    const { data_base64, mime } = kind.Image;
    const src = `data:${mime || "image/png"};base64,${data_base64}`;
    return (
      <div className="deck-el-image-wrap">
        <img className="deck-el-image" src={src} alt="Slayt görseli" draggable={false} />
      </div>
    );
  }

  if ("Table" in kind) {
    const { rows, header_fill, cell_fill, text_color } = kind.Table;
    const rawHeaderBg = header_fill ?? "#C43E1C";
    const rawBodyBg = cell_fill ?? "#FFFFFF";
    const rawFg = text_color ?? "#242424";
    const headerBg =
      resolveDarkPreviewFillColor(rawHeaderBg, darkCanvasPreview, surfaceBg) ?? rawHeaderBg;
    const bodyBg =
      resolveDarkPreviewFillColor(rawBodyBg, darkCanvasPreview, surfaceBg) ?? rawBodyBg;
    const headerFg = darkCanvasPreview ? mapTextForDarkCanvas("#FFFFFF", headerBg) : "#FFFFFF";
    const bodyFg = resolveDarkPreviewTextColor(rawFg, darkCanvasPreview, bodyBg);
    const cellBorderColor = darkCanvasPreview
      ? (resolveDarkPreviewBorderColor("#D2D0CE", true, bodyBg) ?? "#525866")
      : undefined;

    return (
      <div className="deck-el-table-wrap">
        <table className="deck-el-table">
          <tbody>
            {rows.map((row, rIdx) => {
              const isHeader = rIdx === 0;
              return (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => {
                    const isCellEditing =
                      interactive &&
                      editingTableCell?.row === rIdx &&
                      editingTableCell?.col === cIdx;
                    return (
                      <td
                        key={cIdx}
                        style={{
                          backgroundColor: isHeader ? headerBg : bodyBg,
                          color: isHeader ? headerFg : bodyFg,
                          borderColor: cellBorderColor,
                          fontWeight: isHeader ? 700 : 400,
                        }}
                        onDoubleClick={(e) => {
                          if (!interactive) return;
                          e.stopPropagation();
                          onStartTableCellEdit?.(rIdx, cIdx);
                        }}
                      >
                        {isCellEditing ? (
                          <input
                            type="text"
                            autoFocus
                            className="deck-el-table-input"
                            style={{ color: isHeader ? headerFg : bodyFg }}
                            value={cell}
                            onChange={(e) => onTableCellChange?.(rIdx, cIdx, e.target.value)}
                            onBlur={() => onFinishEditing?.()}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === "Escape") {
                                e.stopPropagation();
                                onFinishEditing?.();
                              }
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                          />
                        ) : (
                          <span>{cell}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return null;
});
