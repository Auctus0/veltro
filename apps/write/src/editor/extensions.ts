import { Extension, Mark, Node, mergeAttributes, type CommandProps, type Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TextStyle, Color, FontFamily, FontSize } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  mapFillForDarkCanvas,
  mapHighlightForDarkCanvas,
  mapTextForDarkCanvas,
} from "@veltro/ui";

export const PAGE_GAP_PX = 24;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    lineSpacing: {
      setLineSpacing: (spacing: number) => ReturnType;
    };
    pageBreak: {
      insertPageBreak: () => ReturnType;
      insertBlankPage: () => ReturnType;
    };
    superscript: {
      setSuperscript: () => ReturnType;
      toggleSuperscript: () => ReturnType;
      unsetSuperscript: () => ReturnType;
    };
    subscript: {
      setSubscript: () => ReturnType;
      toggleSubscript: () => ReturnType;
      unsetSubscript: () => ReturnType;
    };
    indent: {
      increaseIndent: () => ReturnType;
      decreaseIndent: () => ReturnType;
    };
  }
}

export const LineSpacingExtension = Extension.create({
  name: "lineSpacing",

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          lineSpacing: {
            default: 1.15,
            parseHTML: (element) => {
              const raw = element.style.lineHeight;
              const parsed = raw ? parseFloat(raw) : NaN;
              return Number.isFinite(parsed) && parsed > 0 ? parsed : 1.15;
            },
            renderHTML: (attributes) => {
              const val = attributes.lineSpacing;
              if (!val) return {};
              return { style: `line-height: ${val}` };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setLineSpacing:
        (spacing: number) =>
        ({ commands }) => {
          const p = commands.updateAttributes("paragraph", { lineSpacing: spacing });
          const h = commands.updateAttributes("heading", { lineSpacing: spacing });
          return p || h;
        },
    };
  },
});

const INDENT_STEP_PX = 28;
const MAX_INDENT_LEVEL = 8;

export const IndentExtension = Extension.create({
  name: "indent",

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element) => {
              const attr = element.getAttribute("data-indent");
              if (attr) {
                const parsed = parseInt(attr, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  return Math.min(MAX_INDENT_LEVEL, parsed);
                }
              }
              const ml = parseFloat(element.style.marginLeft);
              if (Number.isFinite(ml) && ml > 0) {
                return Math.min(MAX_INDENT_LEVEL, Math.max(0, Math.round(ml / INDENT_STEP_PX)));
              }
              return 0;
            },
            renderHTML: (attributes) => {
              const level = Number(attributes.indent ?? 0);
              if (!Number.isFinite(level) || level <= 0) return {};
              const clamped = Math.min(MAX_INDENT_LEVEL, Math.round(level));
              return {
                "data-indent": String(clamped),
                style: `margin-left: ${clamped * INDENT_STEP_PX}px`,
              };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    const adjustBlockIndent =
      (delta: 1 | -1) =>
      ({ tr, state, dispatch }: CommandProps): boolean => {
        const { from, to } = state.selection;
        let changed = false;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (node.type.name === "paragraph" || node.type.name === "heading") {
            const cur = Number(node.attrs.indent ?? 0);
            const next = Math.min(MAX_INDENT_LEVEL, Math.max(0, cur + delta));
            if (next !== cur) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
              changed = true;
            }
            return false;
          }
          return true;
        });
        if (changed && dispatch) {
          dispatch(tr);
        }
        return changed;
      };

    return {
      increaseIndent:
        () =>
        (props: CommandProps) => {
          if (props.editor.isActive("listItem") && props.commands.sinkListItem("listItem")) {
            return true;
          }
          return adjustBlockIndent(1)(props);
        },
      decreaseIndent:
        () =>
        (props: CommandProps) => {
          if (props.editor.isActive("listItem") && props.commands.liftListItem("listItem")) {
            return true;
          }
          return adjustBlockIndent(-1)(props);
        },
    };
  },
});

export const LinkMark = Mark.create({
  name: "link",
  priority: 1000,
  keepOnSplit: false,
  inclusive: false,

  addAttributes() {
    return {
      href: {
        default: null,
      },
      target: {
        default: "_blank",
      },
      rel: {
        default: "noopener noreferrer",
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[href]:not([href^="javascript:" i])',
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "a",
      mergeAttributes(HTMLAttributes, {
        class: "veltro-link",
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setLink:
        (attrs) =>
        ({ chain }) =>
          chain().setMark(this.name, attrs).run(),
      toggleLink:
        (attrs) =>
        ({ chain }) =>
          chain().toggleMark(this.name, attrs, { extendEmptyMarkRange: true }).run(),
      unsetLink:
        () =>
        ({ chain }) =>
          chain().unsetMark(this.name, { extendEmptyMarkRange: true }).run(),
    };
  },
});

export const SuperscriptMark = Mark.create({
  name: "superscript",
  excludes: "subscript",

  parseHTML() {
    return [
      { tag: "sup" },
      {
        style: "vertical-align",
        getAttrs: (value) => (value === "super" ? {} : false),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["sup", mergeAttributes(HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setSuperscript:
        () =>
        ({ commands }) =>
          commands.setMark(this.name),
      toggleSuperscript:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
      unsetSuperscript:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-.": () => this.editor.commands.toggleSuperscript(),
    };
  },
});

export const SubscriptMark = Mark.create({
  name: "subscript",
  excludes: "superscript",

  parseHTML() {
    return [
      { tag: "sub" },
      {
        style: "vertical-align",
        getAttrs: (value) => (value === "sub" ? {} : false),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["sub", mergeAttributes(HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setSubscript:
        () =>
        ({ commands }) =>
          commands.setMark(this.name),
      toggleSubscript:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
      unsetSubscript:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-,": () => this.editor.commands.toggleSubscript(),
    };
  },
});

export const PageBreakNode = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  priority: 1000,

  parseHTML() {
    return [{ tag: 'div[data-page-break="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-page-break": "true",
        class: "veltro-page-break",
        contenteditable: "false",
      }),
      ["span", { class: "veltro-page-break-label" }, "Sayfa Sonu"],
    ];
  },

  addCommands() {
    const insertBreakWithOptionalParagraph =
      (alwaysInsertParagraph: boolean) =>
      ({ state, tr, dispatch }: CommandProps): boolean => {
        const pageBreakType = state.schema.nodes.pageBreak;
        const paragraphType = state.schema.nodes.paragraph;
        if (!pageBreakType || !paragraphType) return false;

        const { $from, $to } = state.selection;
        let insertPos: number;

        if (
          $from.depth === 1 &&
          $from.sameParent($to) &&
          $from.parent.isTextblock &&
          $from.parentOffset > 0 &&
          $to.parentOffset < $to.parent.content.size
        ) {
          tr.split($from.pos);
          const resolvedAfterFirst = tr.doc.resolve(tr.mapping.map($from.pos));
          insertPos = resolvedAfterFirst.depth >= 1 ? resolvedAfterFirst.before(1) : tr.mapping.map($to.after(1));
        } else if (
          $from.depth === 1 &&
          $from.parent.isTextblock &&
          $from.parentOffset === 0 &&
          $from.parent.content.size > 0
        ) {
          insertPos = $from.before(1);
        } else if ($to.depth >= 1) {
          insertPos = $to.after(1);
        } else {
          insertPos = $to.pos;
        }

        const pbNode = pageBreakType.create();
        const nodesToInsert = [pbNode];
        const needsTrailingParagraph = alwaysInsertParagraph || insertPos >= tr.doc.content.size;
        if (needsTrailingParagraph) {
          nodesToInsert.push(paragraphType.create());
        }

        tr.insert(insertPos, nodesToInsert);

        const targetCursorPos = needsTrailingParagraph
          ? Math.min(tr.doc.content.size, insertPos + pbNode.nodeSize + 1)
          : Math.min(tr.doc.content.size, insertPos + pbNode.nodeSize);

        tr.setSelection(TextSelection.near(tr.doc.resolve(targetCursorPos)));
        tr.scrollIntoView();

        if (dispatch) {
          dispatch(tr);
        }
        return true;
      };

    return {
      insertPageBreak: () => insertBreakWithOptionalParagraph(false),
      insertBlankPage: () => insertBreakWithOptionalParagraph(true),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Enter": () => this.editor.commands.insertPageBreak(),
    };
  },
});

const StyledTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (element) => element.style.backgroundColor || null,
        renderHTML: (attributes) =>
          attributes.backgroundColor
            ? { style: `background-color: ${attributes.backgroundColor}` }
            : {},
      },
    };
  },
});

const StyledTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (element) => element.style.backgroundColor || null,
        renderHTML: (attributes) =>
          attributes.backgroundColor
            ? { style: `background-color: ${attributes.backgroundColor}` }
            : {},
      },
    };
  },
});

export interface PaginationMetrics {
  widthPx: number;
  heightPx: number;
  padTopPx: number;
  padBottomPx: number;
  padLeftPx: number;
  padRightPx: number;
  headerText: string;
  footerText: string;
  showPageNumbers: boolean;
}

export interface PageBreakDecorationInfo {
  pos: number;
  pageNum: number;
  nextPageNum: number;
  height: number;
}

export interface PaginationPluginState {
  metrics: PaginationMetrics;
  breaks: PageBreakDecorationInfo[];
  pageCount: number;
  decorations: DecorationSet;
}

interface PaginationMeta {
  metrics?: PaginationMetrics;
  remeasure?: boolean;
  breaks?: PageBreakDecorationInfo[];
  pageCount?: number;
}

const DEFAULT_PAGINATION_METRICS: PaginationMetrics = {
  widthPx: (210 * 96) / 25.4,
  heightPx: (297 * 96) / 25.4,
  padTopPx: 96,
  padBottomPx: 96,
  padLeftPx: 96,
  padRightPx: 96,
  headerText: "",
  footerText: "",
  showPageNumbers: false,
};

export const paginationPluginKey = new PluginKey<PaginationPluginState>("veltroPagination");

function metricsEqual(a: PaginationMetrics, b: PaginationMetrics): boolean {
  return (
    Math.abs(a.widthPx - b.widthPx) < 0.25 &&
    Math.abs(a.heightPx - b.heightPx) < 0.25 &&
    Math.abs(a.padTopPx - b.padTopPx) < 0.25 &&
    Math.abs(a.padBottomPx - b.padBottomPx) < 0.25 &&
    Math.abs(a.padLeftPx - b.padLeftPx) < 0.25 &&
    Math.abs(a.padRightPx - b.padRightPx) < 0.25 &&
    a.headerText === b.headerText &&
    a.footerText === b.footerText &&
    a.showPageNumbers === b.showPageNumbers
  );
}

function breaksEqual(a: PageBreakDecorationInfo[], b: PageBreakDecorationInfo[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].pos !== b[i].pos ||
      a[i].pageNum !== b[i].pageNum ||
      a[i].nextPageNum !== b[i].nextPageNum ||
      Math.abs(a[i].height - b[i].height) >= 0.5
    ) {
      return false;
    }
  }
  return true;
}

function buildPaginationDecorationSet(
  doc: Editor["state"]["doc"],
  breaks: PageBreakDecorationInfo[],
  pageCount: number,
  metrics: PaginationMetrics
): DecorationSet {
  if (breaks.length === 0) return DecorationSet.empty;

  const widgets = breaks
    .filter((b) => b.pos >= 0 && b.pos <= doc.content.size)
    .map((b) =>
      Decoration.widget(
        b.pos,
        () => {
          const root = document.createElement("div");
          root.className = "veltro-pagination-break";
          root.setAttribute("contenteditable", "false");
          root.setAttribute("aria-hidden", "true");
          root.dataset.paginationWidget = "true";
          root.style.height = `${b.height}px`;

          const footer = document.createElement("div");
          footer.className = "write-pagination-footer";
          footer.style.height = `${metrics.padBottomPx}px`;

          const footerLabel = document.createElement("span");
          footerLabel.className = "write-pagination-hf-text";
          footerLabel.textContent = metrics.footerText;
          footer.appendChild(footerLabel);

          if (metrics.showPageNumbers) {
            const pageNumEl = document.createElement("span");
            pageNumEl.className = "write-page-number-badge";
            pageNumEl.textContent = `Sayfa ${b.pageNum} / ${pageCount}`;
            footer.appendChild(pageNumEl);
          }

          const gap = document.createElement("div");
          gap.className = "write-pagination-gap";
          gap.style.height = `${PAGE_GAP_PX}px`;

          const header = document.createElement("div");
          header.className = "write-pagination-header";
          header.style.height = `${metrics.padTopPx}px`;

          const headerLabel = document.createElement("span");
          headerLabel.className = "write-pagination-hf-text";
          headerLabel.textContent = metrics.headerText;
          header.appendChild(headerLabel);

          root.appendChild(footer);
          root.appendChild(gap);
          root.appendChild(header);
          return root;
        },
        {
          side: -1,
          key: `pb-${b.pos}-${b.pageNum}-${b.nextPageNum}-${pageCount}-${Math.round(b.height * 10)}-${Math.round(metrics.padTopPx)}-${Math.round(metrics.padBottomPx)}-${metrics.showPageNumbers ? 1 : 0}-${metrics.headerText}-${metrics.footerText}`,
        }
      )
    );

  return DecorationSet.create(doc, widgets);
}

export const PaginationExtension = Extension.create({
  name: "pagination",

  addProseMirrorPlugins() {
    return [
      new Plugin<PaginationPluginState>({
        key: paginationPluginKey,
        state: {
          init: () => ({
            metrics: DEFAULT_PAGINATION_METRICS,
            breaks: [],
            pageCount: 1,
            decorations: DecorationSet.empty,
          }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(paginationPluginKey) as PaginationMeta | undefined;
            if (meta) {
              const nextMetrics = meta.metrics ?? prev.metrics;
              const nextBreaks = meta.breaks ?? (tr.docChanged ? prev.breaks.map((b) => ({ ...b, pos: tr.mapping.map(b.pos) })) : prev.breaks);
              const nextPageCount = meta.pageCount ?? prev.pageCount;

              if (
                metricsEqual(prev.metrics, nextMetrics) &&
                breaksEqual(prev.breaks, nextBreaks) &&
                prev.pageCount === nextPageCount &&
                !tr.docChanged
              ) {
                return prev;
              }

              return {
                metrics: nextMetrics,
                breaks: nextBreaks,
                pageCount: nextPageCount,
                decorations: buildPaginationDecorationSet(
                  newState.doc,
                  nextBreaks,
                  nextPageCount,
                  nextMetrics
                ),
              };
            }

            if (tr.docChanged && prev.breaks.length > 0) {
              const mappedBreaks = prev.breaks.map((b) => ({
                ...b,
                pos: tr.mapping.map(b.pos),
              }));
              return {
                ...prev,
                breaks: mappedBreaks,
                decorations: prev.decorations.map(tr.mapping, newState.doc),
              };
            }

            return prev;
          },
        },
        props: {
          decorations(state) {
            return paginationPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
        view(editorView) {
          let rafId: number | null = null;
          let destroyed = false;
          let lastMeasuredWidth = 0;

          const runMeasure = () => {
            rafId = null;
            if (destroyed || !editorView.dom.isConnected) return;

            const pluginState = paginationPluginKey.getState(editorView.state);
            if (!pluginState) return;

            const { metrics } = pluginState;
            const pmEl = editorView.dom as HTMLElement;
            const unscaledW = pmEl.offsetWidth;
            if (unscaledW <= 0) return;

            const scale = pmEl.getBoundingClientRect().width / unscaledW || 1;
            const usableH = Math.max(120, metrics.heightPx - metrics.padTopPx - metrics.padBottomPx);
            const bridgePx = metrics.padBottomPx + PAGE_GAP_PX + metrics.padTopPx;
            const pageStride = metrics.heightPx + PAGE_GAP_PX;
            const pageBodyStart = (k: number) => k * pageStride;
            const pageBodyEnd = (k: number) => k * pageStride + usableH;

            const blocks: Array<{
              pos: number;
              isPageBreak: boolean;
              boxH: number;
              mt: number;
              mb: number;
            }> = [];

            editorView.state.doc.forEach((node, offset) => {
              const dom = editorView.nodeDOM(offset);
              if (!(dom instanceof HTMLElement) || dom.dataset.paginationWidget === "true") {
                return;
              }
              const rect = dom.getBoundingClientRect();
              const cs = window.getComputedStyle(dom);
              const mt = parseFloat(cs.marginTop) || 0;
              const mb = parseFloat(cs.marginBottom) || 0;
              const boxH = rect.height / scale;
              blocks.push({
                pos: offset,
                isPageBreak: node.type.name === "pageBreak",
                boxH,
                mt,
                mb,
              });
            });

            const nextBreaks: PageBreakDecorationInfo[] = [];
            let pageIdx = 0;
            let cursorY = 0;
            let prevMb = 0;
            let isFirstOnPage = true;

            for (let i = 0; i < blocks.length; i += 1) {
              const b = blocks[i];

              if (b.isPageBreak) {
                const gap = isFirstOnPage ? b.mt : Math.max(prevMb, b.mt);
                const prevCursorY = cursorY;
                cursorY += gap + b.boxH;
                prevMb = b.mb;

                let nextPage = pageIdx + 1;
                if (prevCursorY > pageBodyEnd(pageIdx) + 0.5) {
                  while (pageBodyStart(nextPage) - (cursorY + prevMb) < bridgePx - 20) {
                    nextPage += 1;
                  }
                }
                const spacerH = Math.max(
                  PAGE_GAP_PX + metrics.padTopPx + 24,
                  pageBodyStart(nextPage) - (cursorY + prevMb)
                );
                const nextNodePos =
                  i + 1 < blocks.length ? blocks[i + 1].pos : editorView.state.doc.content.size;

                nextBreaks.push({
                  pos: nextNodePos,
                  pageNum: pageIdx + 1,
                  nextPageNum: nextPage + 1,
                  height: spacerH,
                });

                pageIdx = nextPage;
                cursorY = pageBodyStart(pageIdx);
                prevMb = 0;
                isFirstOnPage = true;
                continue;
              }

              const gap = isFirstOnPage ? b.mt : Math.max(prevMb, b.mt);
              const blockEnd = cursorY + gap + b.boxH;

              if (blockEnd <= pageBodyEnd(pageIdx) + 0.5 || isFirstOnPage) {
                cursorY = blockEnd;
                prevMb = b.mb;
                isFirstOnPage = false;
                while (cursorY > pageBodyEnd(pageIdx) + 0.5) {
                  pageIdx += 1;
                }
              } else {
                const contentEndOnPrevPage = cursorY + prevMb;
                let nextPage = pageIdx + 1;
                while (pageBodyStart(nextPage) - contentEndOnPrevPage < bridgePx - 0.5) {
                  nextPage += 1;
                }
                const spacerH = pageBodyStart(nextPage) - contentEndOnPrevPage;

                nextBreaks.push({
                  pos: b.pos,
                  pageNum: pageIdx + 1,
                  nextPageNum: nextPage + 1,
                  height: spacerH,
                });

                pageIdx = nextPage;
                cursorY = pageBodyStart(pageIdx) + b.mt + b.boxH;
                prevMb = b.mb;
                isFirstOnPage = false;
                while (cursorY > pageBodyEnd(pageIdx) + 0.5) {
                  pageIdx += 1;
                }
              }
            }

            const nextPageCount = Math.max(1, pageIdx + 1);
            if (
              !breaksEqual(pluginState.breaks, nextBreaks) ||
              pluginState.pageCount !== nextPageCount
            ) {
              const tr = editorView.state.tr.setMeta(paginationPluginKey, {
                breaks: nextBreaks,
                pageCount: nextPageCount,
              } satisfies PaginationMeta);
              editorView.dispatch(tr);
            }
          };

          const scheduleMeasure = () => {
            if (destroyed) return;
            if (rafId !== null) {
              window.cancelAnimationFrame(rafId);
            }
            rafId = window.requestAnimationFrame(runMeasure);
          };

          const handleImageLoad = (event: Event) => {
            if (event.target instanceof HTMLImageElement) {
              scheduleMeasure();
            }
          };

          editorView.dom.addEventListener("load", handleImageLoad, true);

          let resizeObserver: ResizeObserver | null = null;
          if (typeof ResizeObserver !== "undefined") {
            resizeObserver = new ResizeObserver(() => {
              const currentW = (editorView.dom as HTMLElement).clientWidth;
              if (currentW !== lastMeasuredWidth) {
                lastMeasuredWidth = currentW;
                scheduleMeasure();
              }
            });
            resizeObserver.observe(editorView.dom);
          }

          scheduleMeasure();

          return {
            update(view, prevState) {
              const prevMeta = paginationPluginKey.getState(prevState);
              const currMeta = paginationPluginKey.getState(view.state);
              const metricsChanged =
                prevMeta && currMeta ? !metricsEqual(prevMeta.metrics, currMeta.metrics) : false;

              if (view.state.doc !== prevState.doc || metricsChanged) {
                scheduleMeasure();
              }
            },
            destroy() {
              destroyed = true;
              if (rafId !== null) {
                window.cancelAnimationFrame(rafId);
              }
              editorView.dom.removeEventListener("load", handleImageLoad, true);
              resizeObserver?.disconnect();
            },
          };
        },
      }),
    ];
  },
});

export function updatePaginationMetrics(editor: Editor, metrics: PaginationMetrics): void {
  const current = paginationPluginKey.getState(editor.state);
  if (current && metricsEqual(current.metrics, metrics)) {
    return;
  }
  const tr = editor.state.tr.setMeta(paginationPluginKey, {
    metrics,
    remeasure: true,
  } satisfies PaginationMeta);
  editor.view.dispatch(tr);
}

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchState {
  query: string;
  matchCase: boolean;
  activeIndex: number;
  matches: SearchMatch[];
}

export const searchPluginKey = new PluginKey<SearchState>("veltroSearch");

export function findMatchesInDoc(
  doc: Editor["state"]["doc"],
  query: string,
  matchCase: boolean
): SearchMatch[] {
  if (!query) return [];
  const matches: SearchMatch[] = [];
  const needle = matchCase ? query : query.toLocaleLowerCase("tr-TR");

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const haystack = matchCase ? node.text : node.text.toLocaleLowerCase("tr-TR");
    let idx = 0;
    while (idx <= haystack.length - needle.length) {
      const found = haystack.indexOf(needle, idx);
      if (found === -1) break;
      matches.push({
        from: pos + found,
        to: pos + found + needle.length,
      });
      idx = found + Math.max(1, needle.length);
    }
  });

  return matches;
}

export const SearchHighlightExtension = Extension.create({
  name: "searchHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchPluginKey,
        state: {
          init: () => ({
            query: "",
            matchCase: false,
            activeIndex: -1,
            matches: [],
          }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(searchPluginKey) as
              | Partial<Pick<SearchState, "query" | "matchCase" | "activeIndex">>
              | undefined;
            if (meta) {
              const query = meta.query ?? prev.query;
              const matchCase = meta.matchCase ?? prev.matchCase;
              const matches = findMatchesInDoc(newState.doc, query, matchCase);
              let activeIndex = meta.activeIndex ?? prev.activeIndex;
              if (matches.length === 0) {
                activeIndex = -1;
              } else if (activeIndex < 0 || activeIndex >= matches.length) {
                activeIndex = 0;
              }
              return { query, matchCase, activeIndex, matches };
            }
            if (tr.docChanged && prev.query) {
              const matches = findMatchesInDoc(newState.doc, prev.query, prev.matchCase);
              const activeIndex =
                matches.length === 0
                  ? -1
                  : Math.min(Math.max(0, prev.activeIndex), matches.length - 1);
              return { ...prev, matches, activeIndex };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            const pluginState = searchPluginKey.getState(state);
            if (!pluginState || pluginState.matches.length === 0) {
              return DecorationSet.empty;
            }
            const decos = pluginState.matches.map((match, idx) =>
              Decoration.inline(match.from, match.to, {
                class:
                  idx === pluginState.activeIndex
                    ? "veltro-search-match is-current"
                    : "veltro-search-match",
              })
            );
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

export function updateEditorSearch(
  editor: Editor,
  query: string,
  matchCase: boolean,
  activeIndex?: number
): SearchState {
  const tr = editor.state.tr.setMeta(searchPluginKey, {
    query,
    matchCase,
    ...(activeIndex !== undefined ? { activeIndex } : {}),
  });
  editor.view.dispatch(tr);
  return (
    searchPluginKey.getState(editor.state) ?? {
      query,
      matchCase,
      activeIndex: -1,
      matches: [],
    }
  );
}

export function stepSearchMatch(
  editor: Editor,
  query: string,
  matchCase: boolean,
  direction: 1 | -1
): SearchState {
  const current = searchPluginKey.getState(editor.state);
  const matches = findMatchesInDoc(editor.state.doc, query, matchCase);
  if (matches.length === 0) {
    return updateEditorSearch(editor, query, matchCase, -1);
  }
  const sameSearch = current && current.query === query && current.matchCase === matchCase;
  const baseIdx = sameSearch ? current.activeIndex : -1;
  const nextIdx =
    baseIdx === -1
      ? direction === 1
        ? 0
        : matches.length - 1
      : (baseIdx + direction + matches.length) % matches.length;

  const target = matches[nextIdx];
  const tr = editor.state.tr
    .setMeta(searchPluginKey, { query, matchCase, activeIndex: nextIdx })
    .setSelection(TextSelection.create(editor.state.doc, target.from, target.to))
    .scrollIntoView();
  editor.view.dispatch(tr);

  return (
    searchPluginKey.getState(editor.state) ?? {
      query,
      matchCase,
      activeIndex: nextIdx,
      matches,
    }
  );
}

export function replaceCurrentSearchMatch(
  editor: Editor,
  query: string,
  replaceText: string,
  matchCase: boolean
): SearchState {
  if (!query) return updateEditorSearch(editor, "", matchCase, -1);
  let state = searchPluginKey.getState(editor.state);
  if (!state || state.query !== query || state.matchCase !== matchCase || state.activeIndex < 0) {
    state = stepSearchMatch(editor, query, matchCase, 1);
  }
  if (state.matches.length === 0 || state.activeIndex < 0) {
    return state;
  }
  const match = state.matches[state.activeIndex];
  const tr = editor.state.tr.insertText(replaceText, match.from, match.to);
  editor.view.dispatch(tr);
  return stepSearchMatch(editor, query, matchCase, 1);
}

export function replaceAllSearchMatches(
  editor: Editor,
  query: string,
  replaceText: string,
  matchCase: boolean
): number {
  if (!query) return 0;
  const matches = findMatchesInDoc(editor.state.doc, query, matchCase);
  if (matches.length === 0) return 0;

  let tr = editor.state.tr;
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const m = matches[i];
    tr = tr.insertText(replaceText, m.from, m.to);
  }
  tr = tr.setMeta(searchPluginKey, { query, matchCase, activeIndex: -1 });
  editor.view.dispatch(tr);
  return matches.length;
}

export const darkCanvasColorPluginKey = new PluginKey<DecorationSet>("veltroDarkCanvasColor");

const DARK_WRITE_CAM_BG = "#1C1E24";
const DARK_WRITE_STD_BG = "#252525";
const DARK_WRITE_TH_BG = "#2E3036";

function resolveDarkWriteSheetBg(): string {
  if (typeof document !== "undefined") {
    const t = document.documentElement.getAttribute("data-theme");
    if (t === "dark") return DARK_WRITE_STD_BG;
  }
  return DARK_WRITE_CAM_BG;
}

function buildDarkCanvasColorDecorations(
  doc: Editor["state"]["doc"],
  sheetBg = resolveDarkWriteSheetBg()
): DecorationSet {
  const decos: Decoration[] = [];

  const walk = (
    node: Editor["state"]["doc"],
    contentStartPos: number,
    cellBg: string,
    cellHasShading: boolean
  ) => {
    node.forEach((child, offset) => {
      const pos = contentStartPos + offset;

      if (child.type.name === "tableCell" || child.type.name === "tableHeader") {
        const rawBg =
          typeof child.attrs.backgroundColor === "string" &&
          child.attrs.backgroundColor.trim()
            ? child.attrs.backgroundColor.trim()
            : null;

        let nextCellBg = child.type.name === "tableHeader" ? DARK_WRITE_TH_BG : sheetBg;
        let nextHasShading = child.type.name === "tableHeader";

        if (rawBg) {
          const mappedCellBg = mapFillForDarkCanvas(rawBg, sheetBg);
          decos.push(
            Decoration.node(pos, pos + child.nodeSize, {
              "data-veltro-dm-cell-bg": "1",
              style: `--veltro-dm-cell-bg: ${mappedCellBg};`,
            })
          );
          nextCellBg = mappedCellBg;
          nextHasShading = true;
        }

        walk(child, pos + 1, nextCellBg, nextHasShading);
        return;
      }

      if (child.isText) {
        const textStyleMark = child.marks.find((m) => m.type.name === "textStyle");
        const highlightMark = child.marks.find((m) => m.type.name === "highlight");
        const linkMark = child.marks.find((m) => m.type.name === "link");

        const rawColor =
          typeof textStyleMark?.attrs.color === "string" &&
          textStyleMark.attrs.color.trim()
            ? textStyleMark.attrs.color.trim()
            : null;

        let effectiveBg = cellBg;
        let mappedHl: string | null = null;

        if (highlightMark) {
          const rawHl =
            typeof highlightMark.attrs.color === "string" &&
            highlightMark.attrs.color.trim()
              ? highlightMark.attrs.color.trim()
              : "#FFFF00";
          mappedHl = mapHighlightForDarkCanvas(rawHl, cellBg);
          effectiveBg = mappedHl;
        }

        const needsTextMap = Boolean(rawColor || mappedHl || cellHasShading);
        let mappedColor: string | null = null;
        if (needsTextMap) {
          const baseFg = rawColor ?? (linkMark ? "#6CA9F8" : null);
          mappedColor = mapTextForDarkCanvas(baseFg, effectiveBg);
        }

        if (mappedHl || mappedColor) {
          const attrs: Record<string, string> = {};
          const styleParts: string[] = [];
          if (mappedHl) {
            attrs["data-veltro-dm-hl"] = "1";
            styleParts.push(`--veltro-dm-hl-bg: ${mappedHl}`);
          }
          if (mappedColor) {
            attrs["data-veltro-dm-color"] = "1";
            styleParts.push(`--veltro-dm-color: ${mappedColor}`);
          }
          attrs.style = `${styleParts.join("; ")};`;
          decos.push(Decoration.inline(pos, pos + child.nodeSize, attrs));
        }
        return;
      }

      if (child.content.size > 0) {
        walk(child, pos + 1, cellBg, cellHasShading);
      }
    });
  };

  walk(doc, 0, sheetBg, false);
  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

/**
 * Display-only ProseMirror decoration plugin that adapts foreground text, highlight,
 * and table cell shading colors on dark surfaces without ever mutating document marks.
 */
export const DarkCanvasColorExtension = Extension.create({
  name: "darkCanvasColor",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: darkCanvasColorPluginKey,
        state: {
          init: (_config, state) => buildDarkCanvasColorDecorations(state.doc),
          apply(tr, prev, _oldState, newState) {
            if (tr.docChanged || tr.getMeta(darkCanvasColorPluginKey)) {
              return buildDarkCanvasColorDecorations(newState.doc);
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return darkCanvasColorPluginKey.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

export function refreshDarkCanvasColors(editor: Editor): void {
  const tr = editor.state.tr.setMeta(darkCanvasColorPluginKey, true);
  editor.view.dispatch(tr);
}

export function createWriteExtensions() {
  return [
    StarterKit.configure({
      heading: {
        levels: [1, 2, 3, 4, 5, 6],
      },
      link: false,
    }),
    TextStyle,
    Color,
    FontFamily,
    FontSize,
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({
      types: ["heading", "paragraph"],
    }),
    LineSpacingExtension,
    IndentExtension,
    LinkMark,
    SuperscriptMark,
    SubscriptMark,
    Table.configure({
      resizable: true,
    }),
    TableRow,
    StyledTableHeader,
    StyledTableCell,
    Image.configure({
      inline: false,
      allowBase64: true,
      resize: {
        enabled: true,
        directions: ["top-left", "top-right", "bottom-left", "bottom-right"],
        alwaysPreserveAspectRatio: true,
        minWidth: 36,
        minHeight: 36,
      },
    }),
    PageBreakNode,
    PaginationExtension,
    SearchHighlightExtension,
    DarkCanvasColorExtension,
  ];
}
