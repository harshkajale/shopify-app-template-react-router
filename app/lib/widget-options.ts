export const WIDGET_STYLES = [
  { key: "card", label: "Card", icon: "M4 4h40v24H4z M9 10h18 M9 15h26 M9 22h10" },
  { key: "minimal", label: "Minimal", icon: "M6 7h22 M6 13h34 M6 24h14 M6 27h14" },
  { key: "banner", label: "Banner", icon: "M4 8h40v16H4z M9 16h16 M33 13h8v6h-8z" },
  { key: "list", label: "List", icon: "M4 5h10v6H4z M18 7h26 M4 14h10v6H4z M18 16h26 M4 23h10v6H4z M18 25h26" },
  { key: "tiers", label: "Discount tiers", icon: "M4 4h40v24H4z M8 10h32 M8 16h32 M8 22h32" },
] as const;

// Keep in step with ACCENTS in extensions/bundle-widget/assets/bundle-widget.js
export const ACCENTS = [
  { key: "yellow", label: "Yellow", color: "#ffee00", tint: "#fffbd6" },
  { key: "blue", label: "Blue", color: "#1f5fd1", tint: "#eaf0fb" },
  { key: "black", label: "Black", color: "#1a1a1a", tint: "#f1f1ef" },
  { key: "green", label: "Green", color: "#2f7a4f", tint: "#e6f2ea" },
  { key: "clay", label: "Terracotta", color: "#b4532f", tint: "#f8e8e0" },
] as const;

export const LAYOUTS = [
  {
    key: "builder",
    label: "Box builder",
    description: "Opens a separate screen with slots, a progress bar and a running total.",
  },
  {
    key: "inline",
    label: "Inline picker",
    description: "Shoppers pick items right on the product page.",
  },
] as const;

export type WidgetStyle = (typeof WIDGET_STYLES)[number]["key"];
export type AccentPreset = (typeof ACCENTS)[number]["key"];
/** A preset key, or a custom colour as "#rrggbb". */
export type AccentKey = AccentPreset | `#${string}`;
export type WidgetLayout = (typeof LAYOUTS)[number]["key"];

export const DEFAULT_ACCENT: AccentPreset = "yellow";

// Keep in step with accent helpers in extensions/bundle-widget/assets/bundle-widget.js
function toHex(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return null;
}

/** A preset key or a "#rrggbb" colour; anything else falls back to the default. */
export function normalizeAccent(value: unknown): AccentKey {
  if (typeof value !== "string") return DEFAULT_ACCENT;
  const preset = ACCENTS.find((a) => a.key === value);
  if (preset) return preset.key;
  const hex = toHex(value);
  if (!hex) return DEFAULT_ACCENT;
  // A custom colour equal to a preset selects that preset
  return ACCENTS.find((a) => a.color === hex)?.key ?? (hex as AccentKey);
}

function luminance(hex: string) {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function mixWithWhite(hex: string, amount: number) {
  const out = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(255 - (255 - c) * amount)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${out.join("")}`;
}

/**
 * Colours for an accent: `color` fills, `tint` is a light background,
 * `on` is text on a `color` fill, `ink` is accent text on white
 * (dark for light accents such as yellow, so it stays readable).
 */
export function resolveAccent(value: unknown) {
  const key = normalizeAccent(value);
  const preset = ACCENTS.find((a) => a.key === key);
  const color = preset ? preset.color : key;
  const tint = preset ? preset.tint : mixWithWhite(color, 0.14);
  // White text needs a contrast of 3:1 or more, otherwise use near-black
  const light = 1.05 / (luminance(color) + 0.05) < 3;
  return {
    color,
    tint,
    on: light ? "#1a1a1a" : "#ffffff",
    ink: light ? "#1a1a1a" : color,
  };
}

export function pickOption<T extends string>(
  options: readonly { key: T }[],
  value: unknown,
): T {
  return options.find((option) => option.key === value)?.key ?? options[0].key;
}
