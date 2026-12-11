import type { JSONContent } from "@tiptap/core";
import type {
  DocBlock,
  DocTableCell,
  DocTableRow,
  DocumentMetadata,
  TextAlign,
  TextRun,
  WordDocument,
} from "../types/document.ts";

type CssTextAlign = "left" | "center" | "right" | "justify";

interface TipTapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

function normalizeHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#")) return trimmed;
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return `#${trimmed}`;
  return trimmed;
}

export function textAlignToCss(align: TextAlign | undefined): CssTextAlign {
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

export function cssToTextAlign(align: unknown): TextAlign {
  switch (align) {
    case "center":
      return "Center";
    case "right":
      return "Right";
    case "justify":
      return "Justify";
    default:
      return "Left";
  }
}

function parseFontSizePt(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.endsWith("pt")) {
    const val = parseFloat(trimmed.slice(0, -2));
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (trimmed.endsWith("px")) {
    const val = parseFloat(trimmed.slice(0, -2));
    return Number.isFinite(val) && val > 0 ? Math.round(val * 0.75 * 10) / 10 : null;
  }
  const val = parseFloat(trimmed);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function runsToTipTapContent(runs: TextRun[]): JSONContent[] {
  const nodes: JSONContent[] = [];

  for (const run of runs) {
    if (!run.text) continue;

    const marks: TipTapMark[] = [];
    if (run.bold) marks.push({ type: "bold" });
    if (run.italic) marks.push({ type: "italic" });
    if (run.underline) marks.push({ type: "underline" });
    if (run.strike) marks.push({ type: "strike" });

    const color = normalizeHex(run.color);
    const fontFamily = run.font_family?.trim() || null;
    const fontSize =
      run.font_size_pt && Number.isFinite(run.font_size_pt) && run.font_size_pt > 0
        ? `${run.font_size_pt}pt`
        : null;

    if (color || fontFamily || fontSize) {
      marks.push({
        type: "textStyle",
        attrs: {
          color,
          fontFamily,
          fontSize,
        },
      });
    }

    const highlight = normalizeHex(run.highlight);
    if (highlight) {
      marks.push({
        type: "highlight",
        attrs: { color: highlight },
      });
    }

    if (run.superscript) {
      marks.push({ type: "superscript" });
    }
    if (run.subscript) {
      marks.push({ type: "subscript" });
    }
    if (run.link && run.link.trim()) {
      marks.push({
        type: "link",
        attrs: {
          href: run.link.trim(),
          target: "_blank",
          rel: "noopener noreferrer",
        },
      });
    }

    const parts = run.text.split("\n");
    parts.forEach((part, index) => {
      if (part.length > 0) {
        nodes.push({
          type: "text",
          text: part,
          ...(marks.length > 0 ? { marks } : {}),
        });
      }
      if (index < parts.length - 1) {
        nodes.push({ type: "hardBreak" });
      }
    });
  }

  return nodes;
}

function tiptapInlineToRuns(content: JSONContent[] | undefined): TextRun[] {
  if (!content || content.length === 0) return [];
  const runs: TextRun[] = [];

  for (const node of content) {
    if (node.type === "hardBreak") {
      runs.push({
        text: "\n",
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        font_family: null,
        font_size_pt: null,
        color: null,
        highlight: null,
      });
      continue;
    }

    if (node.type !== "text" || typeof node.text !== "string" || node.text.length === 0) {
      continue;
    }

    const run: TextRun = {
      text: node.text,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      font_family: null,
      font_size_pt: null,
      color: null,
      highlight: null,
    };

    for (const mark of node.marks ?? []) {
      switch (mark.type) {
        case "bold":
          run.bold = true;
          break;
        case "italic":
          run.italic = true;
          break;
        case "underline":
          run.underline = true;
          break;
        case "strike":
          run.strike = true;
          break;
        case "highlight": {
          const hl = typeof mark.attrs?.color === "string" ? normalizeHex(mark.attrs.color) : null;
          run.highlight = hl;
          break;
        }
        case "superscript":
          run.superscript = true;
          break;
        case "subscript":
          run.subscript = true;
          break;
        case "link": {
          const href = typeof mark.attrs?.href === "string" ? mark.attrs.href.trim() : "";
          if (href) {
            run.link = href;
          }
          break;
        }
        case "textStyle": {
          const attrs = mark.attrs ?? {};
          if (typeof attrs.color === "string") {
            run.color = normalizeHex(attrs.color);
          }
          if (typeof attrs.fontFamily === "string" && attrs.fontFamily.trim()) {
            run.font_family = attrs.fontFamily.trim();
          }
          const pt = parseFontSizePt(attrs.fontSize);
          if (pt !== null) {
            run.font_size_pt = pt;
          }
          break;
        }
      }
    }

    runs.push(run);
  }

  return mergeAdjacentRuns(runs);
}

function mergeAdjacentRuns(runs: TextRun[]): TextRun[] {
  const merged: TextRun[] = [];
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.bold === run.bold &&
      prev.italic === run.italic &&
      prev.underline === run.underline &&
      prev.strike === run.strike &&
      prev.font_family === run.font_family &&
      prev.font_size_pt === run.font_size_pt &&
      prev.color === run.color &&
      prev.highlight === run.highlight &&
      Boolean(prev.superscript) === Boolean(run.superscript) &&
      Boolean(prev.subscript) === Boolean(run.subscript) &&
      (prev.link ?? null) === (run.link ?? null)
    ) {
      prev.text += run.text;
    } else {
      merged.push({ ...run });
    }
  }
  return merged;
}

function parseDataUrl(src: string): { mime: string; data_base64: string } {
  const match = /^data:([^;]+);base64,(.*)$/s.exec(src.trim());
  if (match) {
    return {
      mime: match[1] || "image/png",
      data_base64: match[2] || "",
    };
  }
  return {
    mime: "image/png",
    data_base64: src,
  };
}

function buildDataUrl(dataBase64: string, mime: string): string {
  const trimmed = dataBase64.trim();
  if (trimmed.startsWith("data:")) return trimmed;
  return `data:${mime || "image/png"};base64,${trimmed}`;
}

function paragraphIrToTipTapNode(p: Extract<DocBlock, { Paragraph: unknown }>["Paragraph"]): JSONContent {
  const inline = runsToTipTapContent(p.runs);
  const lineSpacing =
    typeof p.line_spacing === "number" && p.line_spacing > 0 ? p.line_spacing : 1.15;
  const indent =
    typeof p.indent_level === "number" && Number.isFinite(p.indent_level) && p.indent_level > 0
      ? Math.min(8, Math.round(p.indent_level))
      : 0;

  if (p.heading_level !== null && p.heading_level >= 1 && p.heading_level <= 6) {
    return {
      type: "heading",
      attrs: {
        level: p.heading_level,
        textAlign: textAlignToCss(p.align),
        lineSpacing,
        ...(indent > 0 ? { indent } : {}),
      },
      ...(inline.length > 0 ? { content: inline } : {}),
    };
  }

  return {
    type: "paragraph",
    attrs: {
      textAlign: textAlignToCss(p.align),
      lineSpacing,
      ...(indent > 0 ? { indent } : {}),
    },
    ...(inline.length > 0 ? { content: inline } : {}),
  };
}

export function wordDocumentToTiptap(doc: WordDocument): JSONContent {
  const content: JSONContent[] = [];
  let pendingBlockquote: JSONContent[] = [];

  const flushBlockquote = () => {
    if (pendingBlockquote.length > 0) {
      content.push({
        type: "blockquote",
        content: pendingBlockquote,
      });
      pendingBlockquote = [];
    }
  };

  for (const block of doc.blocks) {
    if (block === "PageBreak") {
      flushBlockquote();
      content.push({ type: "pageBreak" });
      continue;
    }

    if ("Paragraph" in block) {
      const p = block.Paragraph;
      if (p.horizontal_rule) {
        flushBlockquote();
        content.push({ type: "horizontalRule" });
        continue;
      }

      const node = paragraphIrToTipTapNode(p);
      if (p.blockquote) {
        pendingBlockquote.push(node);
      } else {
        flushBlockquote();
        content.push(node);
      }
      continue;
    }

    flushBlockquote();

    if ("BulletList" in block) {
      const items = block.BulletList.items.length > 0 ? block.BulletList.items : [[]];
      content.push({
        type: "bulletList",
        content: items.map((itemRuns) => {
          const inline = runsToTipTapContent(itemRuns);
          return {
            type: "listItem",
            content: [
              {
                type: "paragraph",
                ...(inline.length > 0 ? { content: inline } : {}),
              },
            ],
          };
        }),
      });
      continue;
    }

    if ("OrderedList" in block) {
      const items = block.OrderedList.items.length > 0 ? block.OrderedList.items : [[]];
      content.push({
        type: "orderedList",
        content: items.map((itemRuns) => {
          const inline = runsToTipTapContent(itemRuns);
          return {
            type: "listItem",
            content: [
              {
                type: "paragraph",
                ...(inline.length > 0 ? { content: inline } : {}),
              },
            ],
          };
        }),
      });
      continue;
    }

    if ("Table" in block) {
      const rows = block.Table.rows;
      if (rows.length === 0) continue;
      content.push({
        type: "table",
        content: rows.map((row) => ({
          type: "tableRow",
          content: row.cells.map((cell) => {
            const inline = runsToTipTapContent(cell.runs);
            return {
              type: row.is_header ? "tableHeader" : "tableCell",
              attrs: {
                backgroundColor: normalizeHex(cell.background),
              },
              content: [
                {
                  type: "paragraph",
                  attrs: {
                    textAlign: textAlignToCss(cell.align),
                    lineSpacing: 1.15,
                  },
                  ...(inline.length > 0 ? { content: inline } : {}),
                },
              ],
            };
          }),
        })),
      });
      continue;
    }

    if ("Image" in block) {
      const img = block.Image;
      content.push({
        type: "image",
        attrs: {
          src: buildDataUrl(img.data_base64, img.mime),
          alt: img.alt || "",
          width: img.width_px > 0 ? img.width_px : 320,
          height: img.height_px > 0 ? img.height_px : 200,
        },
      });
    }
  }

  flushBlockquote();

  if (content.length === 0) {
    content.push({
      type: "paragraph",
      attrs: {
        textAlign: "left",
        lineSpacing: 1.15,
      },
    });
  }

  return {
    type: "doc",
    content,
  };
}

function extractListItemRuns(listItem: JSONContent): TextRun[] {
  const itemRuns: TextRun[] = [];
  const children = listItem.content ?? [];
  children.forEach((child, idx) => {
    if (idx > 0 && itemRuns.length > 0) {
      itemRuns.push({
        text: "\n",
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        font_family: null,
        font_size_pt: null,
        color: null,
        highlight: null,
      });
    }
    if (child.content) {
      itemRuns.push(...tiptapInlineToRuns(child.content));
    }
  });
  return mergeAdjacentRuns(itemRuns);
}

export function tiptapToWordDocument(
  tiptapDoc: JSONContent,
  meta: DocumentMetadata
): WordDocument {
  const blocks: DocBlock[] = [];

  for (const node of tiptapDoc.content ?? []) {
    switch (node.type) {
      case "paragraph": {
        const lineSpacing =
          typeof node.attrs?.lineSpacing === "number" && node.attrs.lineSpacing > 0
            ? node.attrs.lineSpacing
            : 1.15;
        const indentLevel =
          typeof node.attrs?.indent === "number" && node.attrs.indent > 0
            ? Math.min(8, Math.round(node.attrs.indent))
            : undefined;
        blocks.push({
          Paragraph: {
            heading_level: null,
            align: cssToTextAlign(node.attrs?.textAlign),
            line_spacing: lineSpacing,
            runs: tiptapInlineToRuns(node.content),
            ...(indentLevel ? { indent_level: indentLevel } : {}),
          },
        });
        break;
      }

      case "heading": {
        const rawLevel = Number(node.attrs?.level ?? 1);
        const headingLevel = Math.min(6, Math.max(1, Math.round(rawLevel)));
        const lineSpacing =
          typeof node.attrs?.lineSpacing === "number" && node.attrs.lineSpacing > 0
            ? node.attrs.lineSpacing
            : 1.15;
        const indentLevel =
          typeof node.attrs?.indent === "number" && node.attrs.indent > 0
            ? Math.min(8, Math.round(node.attrs.indent))
            : undefined;
        blocks.push({
          Paragraph: {
            heading_level: headingLevel,
            align: cssToTextAlign(node.attrs?.textAlign),
            line_spacing: lineSpacing,
            runs: tiptapInlineToRuns(node.content),
            ...(indentLevel ? { indent_level: indentLevel } : {}),
          },
        });
        break;
      }

      case "bulletList": {
        const items = (node.content ?? [])
          .filter((item) => item.type === "listItem")
          .map(extractListItemRuns);
        blocks.push({
          BulletList: { items },
        });
        break;
      }

      case "orderedList": {
        const items = (node.content ?? [])
          .filter((item) => item.type === "listItem")
          .map(extractListItemRuns);
        blocks.push({
          OrderedList: { items },
        });
        break;
      }

      case "table": {
        const rows: DocTableRow[] = [];
        for (const rowNode of node.content ?? []) {
          if (rowNode.type !== "tableRow") continue;
          const cells: DocTableCell[] = [];
          let isHeader = false;

          for (const cellNode of rowNode.content ?? []) {
            if (cellNode.type === "tableHeader") {
              isHeader = true;
            }
            const cellParagraphs = cellNode.content ?? [];
            const firstAlign = cellParagraphs[0]?.attrs?.textAlign;
            const cellRuns: TextRun[] = [];
            cellParagraphs.forEach((p, idx) => {
              if (idx > 0 && cellRuns.length > 0) {
                cellRuns.push({
                  text: "\n",
                  bold: false,
                  italic: false,
                  underline: false,
                  strike: false,
                  font_family: null,
                  font_size_pt: null,
                  color: null,
                  highlight: null,
                });
              }
              cellRuns.push(...tiptapInlineToRuns(p.content));
            });

            const bg =
              typeof cellNode.attrs?.backgroundColor === "string"
                ? normalizeHex(cellNode.attrs.backgroundColor)
                : null;

            cells.push({
              runs: mergeAdjacentRuns(cellRuns),
              align: cssToTextAlign(firstAlign),
              background: bg,
            });
          }

          rows.push({
            cells,
            is_header: isHeader,
          });
        }

        if (rows.length > 0) {
          blocks.push({ Table: { rows } });
        }
        break;
      }

      case "image": {
        const src = typeof node.attrs?.src === "string" ? node.attrs.src : "";
        if (!src) break;
        const { mime, data_base64 } = parseDataUrl(src);
        const widthPx = Math.max(16, Math.round(Number(node.attrs?.width) || 320));
        const heightPx = Math.max(16, Math.round(Number(node.attrs?.height) || 200));
        const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
        blocks.push({
          Image: {
            data_base64,
            mime,
            width_px: widthPx,
            height_px: heightPx,
            alt,
          },
        });
        break;
      }

      case "pageBreak": {
        blocks.push("PageBreak");
        break;
      }

      case "horizontalRule": {
        blocks.push({
          Paragraph: {
            heading_level: null,
            align: "Left",
            line_spacing: 1.15,
            runs: [
              {
                text: "────────────────────────────────────────",
                bold: false,
                italic: false,
                underline: false,
                strike: false,
                font_family: null,
                font_size_pt: null,
                color: "#C8C6C4",
                highlight: null,
              },
            ],
            horizontal_rule: true,
          },
        });
        break;
      }

      case "blockquote": {
        const inner = node.content ?? [];
        if (inner.length === 0) {
          blocks.push({
            Paragraph: {
              heading_level: null,
              align: "Left",
              line_spacing: 1.15,
              runs: [],
              blockquote: true,
            },
          });
          break;
        }
        for (const child of inner) {
          if (child.type === "heading") {
            const rawLevel = Number(child.attrs?.level ?? 1);
            const headingLevel = Math.min(6, Math.max(1, Math.round(rawLevel)));
            const lineSpacing =
              typeof child.attrs?.lineSpacing === "number" && child.attrs.lineSpacing > 0
                ? child.attrs.lineSpacing
                : 1.15;
            blocks.push({
              Paragraph: {
                heading_level: headingLevel,
                align: cssToTextAlign(child.attrs?.textAlign),
                line_spacing: lineSpacing,
                runs: tiptapInlineToRuns(child.content),
                blockquote: true,
              },
            });
          } else if (child.type === "bulletList") {
            const items = (child.content ?? [])
              .filter((item) => item.type === "listItem")
              .map(extractListItemRuns);
            blocks.push({ BulletList: { items } });
          } else if (child.type === "orderedList") {
            const items = (child.content ?? [])
              .filter((item) => item.type === "listItem")
              .map(extractListItemRuns);
            blocks.push({ OrderedList: { items } });
          } else {
            const lineSpacing =
              typeof child.attrs?.lineSpacing === "number" && child.attrs.lineSpacing > 0
                ? child.attrs.lineSpacing
                : 1.15;
            blocks.push({
              Paragraph: {
                heading_level: null,
                align: cssToTextAlign(child.attrs?.textAlign),
                line_spacing: lineSpacing,
                runs: tiptapInlineToRuns(child.content),
                blockquote: true,
              },
            });
          }
        }
        break;
      }

      case "codeBlock": {
        const inner = node.content ?? [];
        blocks.push({
          Paragraph: {
            heading_level: null,
            align: "Left",
            line_spacing: 1.15,
            runs: tiptapInlineToRuns(inner),
          },
        });
        break;
      }
    }
  }

  return {
    page_setup: { ...meta.page_setup },
    header_text: meta.header_text,
    footer_text: meta.footer_text,
    show_page_numbers: meta.show_page_numbers,
    blocks,
  };
}
