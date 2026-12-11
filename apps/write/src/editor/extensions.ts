import { Extension, Node, mergeAttributes, type Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TextStyle, Color, FontFamily, FontSize } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    lineSpacing: {
      setLineSpacing: (spacing: number) => ReturnType;
    };
    pageBreak: {
      insertPageBreak: () => ReturnType;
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

export const PageBreakNode = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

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
    return {
      insertPageBreak:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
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

export function createWriteExtensions() {
  return [
    StarterKit.configure({
      heading: {
        levels: [1, 2, 3, 4, 5, 6],
      },
      link: false,
      horizontalRule: false,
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
    SearchHighlightExtension,
  ];
}
