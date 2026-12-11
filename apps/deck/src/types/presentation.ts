import type { ThemeMode } from "@veltro/ui";

export type AspectRatio = "Ratio16x9" | "Ratio4x3";

export type SlideLayout =
  | "Title"
  | "TitleAndContent"
  | "TwoColumn"
  | "SectionHeader"
  | "Blank";

export type SlideTransition = "None" | "Fade" | "Slide";

export type ShapeKind =
  | "Rect"
  | "RoundedRect"
  | "Ellipse"
  | "Triangle"
  | "Arrow"
  | "Line";

export type TextAlign = "Left" | "Center" | "Right" | "Justify";

export interface SlideTextStyle {
  font_family: string | null;
  font_size_pt: number | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string | null;
  align: TextAlign;
}

export type SlideElementKind =
  | {
      TextBox: {
        text: string;
        text_style: SlideTextStyle;
        fill: string | null;
        stroke: string | null;
      };
    }
  | {
      Shape: {
        shape_kind: ShapeKind;
        fill: string | null;
        stroke: string | null;
        stroke_width: number;
        text: string;
        text_style: SlideTextStyle;
      };
    }
  | {
      Image: {
        data_base64: string;
        mime: string;
      };
    }
  | {
      Table: {
        rows: string[][];
        header_fill: string | null;
        cell_fill: string | null;
        text_color: string | null;
      };
    };

export interface SlideElement {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  z_index: number;
  kind: SlideElementKind;
}

export interface SlideData {
  id: string;
  layout: SlideLayout;
  background_color: string;
  transition: SlideTransition;
  notes: string;
  elements: SlideElement[];
}

export interface Presentation {
  aspect_ratio: AspectRatio;
  theme_id: string;
  slides: SlideData[];
}

export interface RecentFileEntry {
  path: string;
  title: string;
  app_id: "write" | "grid" | "deck";
  opened_at: string;
}

export interface AppSettings {
  theme: ThemeMode;
  ribbon_collapsed: boolean;
  autosave_interval_secs: number;
  /** Darken the working surface in dark themes (display-only; defaults to true). */
  dark_canvas?: boolean;
}

export interface RecoverySnapshot {
  doc_id: string;
  app_id: "write" | "grid" | "deck";
  original_path: string | null;
  title: string;
  updated_at: string;
  payload: Presentation;
}

export interface DeckThemePreset {
  id: string;
  name: string;
  backgroundColor: string;
  titleColor: string;
  bodyColor: string;
  accentColor: string;
  surfaceColor: string;
  borderColor: string;
}

export const DECK_THEMES: DeckThemePreset[] = [
  {
    id: "kurumsal-beyaz",
    name: "Kurumsal Beyaz",
    backgroundColor: "#FFFFFF",
    titleColor: "#242424",
    bodyColor: "#605E5C",
    accentColor: "#C43E1C",
    surfaceColor: "#F3F2F1",
    borderColor: "#E1DFDD",
  },
  {
    id: "ofis-lacivert",
    name: "Ofis Lacivert",
    backgroundColor: "#1B365D",
    titleColor: "#FFFFFF",
    bodyColor: "#D9E2EC",
    accentColor: "#4A90E2",
    surfaceColor: "#24477A",
    borderColor: "#3B629B",
  },
  {
    id: "yonetici-antrasit",
    name: "Yönetici Antrasit",
    backgroundColor: "#202020",
    titleColor: "#F3F2F1",
    bodyColor: "#B3B3B3",
    accentColor: "#C43E1C",
    surfaceColor: "#292929",
    borderColor: "#3A3A3A",
  },
  {
    id: "finans-yesili",
    name: "Finans Yeşili",
    backgroundColor: "#F4F8F5",
    titleColor: "#0D3B26",
    bodyColor: "#2C5E46",
    accentColor: "#107C41",
    surfaceColor: "#E6F2EB",
    borderColor: "#B8D8C6",
  },
  {
    id: "sade-gri",
    name: "Sade Gri",
    backgroundColor: "#F3F2F1",
    titleColor: "#242424",
    bodyColor: "#484644",
    accentColor: "#605E5C",
    surfaceColor: "#FFFFFF",
    borderColor: "#D2D0CE",
  },
  {
    id: "klasik-bordo",
    name: "Klasik Bordo",
    backgroundColor: "#3D1418",
    titleColor: "#FAF5F5",
    bodyColor: "#E2CACA",
    accentColor: "#C43E1C",
    surfaceColor: "#521C22",
    borderColor: "#702A31",
  },
  {
    id: "cam-acik",
    name: "Cam",
    backgroundColor: "#EEF0F4",
    titleColor: "#111318",
    bodyColor: "#5E6472",
    accentColor: "#185ABD",
    surfaceColor: "#FFFFFF",
    borderColor: "#D4D8E0",
  },
  {
    id: "cam-koyu",
    name: "Cam Koyu",
    backgroundColor: "#121418",
    titleColor: "#F2F4F8",
    bodyColor: "#9299A8",
    accentColor: "#3B82F6",
    surfaceColor: "#1C1E24",
    borderColor: "#2C303B",
  },
];

export function getThemePreset(themeId: string): DeckThemePreset {
  return DECK_THEMES.find((t) => t.id === themeId) ?? DECK_THEMES[0];
}

export function makeId(prefix = "id"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getSlideDimensions(aspectRatio: AspectRatio): { width: number; height: number } {
  return aspectRatio === "Ratio4x3"
    ? { width: 720, height: 540 }
    : { width: 960, height: 540 };
}

export function defaultTextStyle(overrides: Partial<SlideTextStyle> = {}): SlideTextStyle {
  return {
    font_family: "Segoe UI",
    font_size_pt: 20,
    bold: false,
    italic: false,
    underline: false,
    color: "#242424",
    align: "Left",
    ...overrides,
  };
}

export function createSlideFromLayout(
  layout: SlideLayout,
  aspectRatio: AspectRatio,
  themeId: string
): SlideData {
  const { width, height } = getSlideDimensions(aspectRatio);
  const theme = getThemePreset(themeId);
  const marginX = Math.round(width * 0.07);
  const contentW = width - marginX * 2;
  const elements: SlideElement[] = [];

  if (layout === "Title") {
    elements.push(
      {
        id: makeId("el"),
        x: marginX,
        y: Math.round(height * 0.3),
        width: contentW,
        height: 100,
        rotation: 0,
        z_index: 1,
        kind: {
          TextBox: {
            text: "Başlık eklemek için tıklayın",
            text_style: defaultTextStyle({
              font_size_pt: 40,
              bold: true,
              color: theme.titleColor,
              align: "Center",
            }),
            fill: null,
            stroke: null,
          },
        },
      },
      {
        id: makeId("el"),
        x: Math.round(width * 0.16),
        y: Math.round(height * 0.52),
        width: Math.round(width * 0.68),
        height: 56,
        rotation: 0,
        z_index: 2,
        kind: {
          TextBox: {
            text: "Alt başlık eklemek için tıklayın",
            text_style: defaultTextStyle({
              font_size_pt: 20,
              color: theme.bodyColor,
              align: "Center",
            }),
            fill: null,
            stroke: null,
          },
        },
      }
    );
  } else if (layout === "TitleAndContent") {
    elements.push(
      {
        id: makeId("el"),
        x: marginX,
        y: 36,
        width: contentW,
        height: 68,
        rotation: 0,
        z_index: 1,
        kind: {
          TextBox: {
            text: "Başlık eklemek için tıklayın",
            text_style: defaultTextStyle({
              font_size_pt: 30,
              bold: true,
              color: theme.titleColor,
              align: "Left",
            }),
            fill: null,
            stroke: null,
          },
        },
      },
      {
        id: makeId("el"),
        x: marginX,
        y: 120,
        width: contentW,
        height: height - 160,
        rotation: 0,
        z_index: 2,
        kind: {
          TextBox: {
            text: "Metin eklemek için tıklayın",
            text_style: defaultTextStyle({
              font_size_pt: 18,
              color: theme.bodyColor,
              align: "Left",
            }),
            fill: theme.surfaceColor,
            stroke: theme.borderColor,
          },
        },
      }
    );
  } else if (layout === "TwoColumn") {
    const gap = 24;
    const colW = Math.round((contentW - gap) / 2);
    elements.push(
      {
        id: makeId("el"),
        x: marginX,
        y: 36,
        width: contentW,
        height: 68,
        rotation: 0,
        z_index: 1,
        kind: {
          TextBox: {
            text: "Başlık eklemek için tıklayın",
            text_style: defaultTextStyle({
              font_size_pt: 30,
              bold: true,
              color: theme.titleColor,
              align: "Left",
            }),
            fill: null,
            stroke: null,
          },
        },
      },
      {
        id: makeId("el"),
        x: marginX,
        y: 120,
        width: colW,
        height: height - 160,
        rotation: 0,
        z_index: 2,
        kind: {
          TextBox: {
            text: "Sol sütun metni",
            text_style: defaultTextStyle({
              font_size_pt: 18,
              color: theme.bodyColor,
              align: "Left",
            }),
            fill: theme.surfaceColor,
            stroke: theme.borderColor,
          },
        },
      },
      {
        id: makeId("el"),
        x: marginX + colW + gap,
        y: 120,
        width: colW,
        height: height - 160,
        rotation: 0,
        z_index: 3,
        kind: {
          TextBox: {
            text: "Sağ sütun metni",
            text_style: defaultTextStyle({
              font_size_pt: 18,
              color: theme.bodyColor,
              align: "Left",
            }),
            fill: theme.surfaceColor,
            stroke: theme.borderColor,
          },
        },
      }
    );
  } else if (layout === "SectionHeader") {
    elements.push(
      {
        id: makeId("el"),
        x: marginX,
        y: Math.round(height * 0.42),
        width: 96,
        height: 5,
        rotation: 0,
        z_index: 1,
        kind: {
          Shape: {
            shape_kind: "Rect",
            fill: theme.accentColor,
            stroke: null,
            stroke_width: 0,
            text: "",
            text_style: defaultTextStyle({ color: "#FFFFFF" }),
          },
        },
      },
      {
        id: makeId("el"),
        x: marginX,
        y: Math.round(height * 0.46),
        width: contentW,
        height: 84,
        rotation: 0,
        z_index: 2,
        kind: {
          TextBox: {
            text: "Bölüm başlığı",
            text_style: defaultTextStyle({
              font_size_pt: 36,
              bold: true,
              color: theme.titleColor,
              align: "Left",
            }),
            fill: null,
            stroke: null,
          },
        },
      }
    );
  }

  return {
    id: makeId("slide"),
    layout,
    background_color: theme.backgroundColor,
    transition: "None",
    notes: "",
    elements,
  };
}

export function createEmptyPresentation(): Presentation {
  return {
    aspect_ratio: "Ratio16x9",
    theme_id: "kurumsal-beyaz",
    slides: [createSlideFromLayout("Title", "Ratio16x9", "kurumsal-beyaz")],
  };
}
