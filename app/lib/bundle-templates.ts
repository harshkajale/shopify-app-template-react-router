import type { BundleState } from "../components/BundleForm";
import { DEFAULT_ACCENT } from "./widget-options";

export type BundleTemplate = {
  key: string;
  label: string;
  description: string;
  title: string;
  type: BundleState["type"];
  minQuantity: number;
  maxQuantity: number | null;
  discountType: BundleState["discountType"];
  discountValue: number | null;
  discountTiers: BundleState["discountTiers"];
};

export const BUNDLE_TEMPLATES: BundleTemplate[] = [
  {
    key: "fbt",
    label: "Frequently bought together",
    description:
      "A fixed set of products with 10% off when bought together.",
    title: "Frequently bought together",
    type: "fixed",
    minQuantity: 1,
    maxQuantity: null,
    discountType: "percentage",
    discountValue: 10,
    discountTiers: [],
  },
  {
    key: "mix",
    label: "Mix & match",
    description:
      "Customers pick their own items, with 15% off when they choose at least two.",
    title: "Mix & match bundle",
    type: "mix_and_match",
    minQuantity: 2,
    maxQuantity: 5,
    discountType: "percentage",
    discountValue: 15,
    discountTiers: [],
  },
  {
    key: "tiered",
    label: "Volume discount",
    description:
      "Savings grow with quantity: 5% for 2 items, 10% for 3, and 15% for 4 or more.",
    title: "Volume bundle",
    type: "mix_and_match",
    minQuantity: 2,
    maxQuantity: null,
    discountType: "tiered",
    discountValue: null,
    discountTiers: [
      { minQuantity: 2, percentage: 5 },
      { minQuantity: 3, percentage: 10 },
      { minQuantity: 4, percentage: 15 },
    ],
  },
  {
    key: "bundle_price",
    label: "Set final bundle price",
    description:
      "Sell the set for one fixed price. The discount is worked out automatically, e.g. products worth 1200 for 999.",
    title: "Bundle deal",
    type: "fixed",
    minQuantity: 1,
    maxQuantity: null,
    discountType: "dynamic",
    discountValue: 999,
    discountTiers: [],
  },
  {
    key: "gift",
    label: "Gift box",
    description: "A curated box of products with a flat $5 off.",
    title: "Gift box",
    type: "fixed",
    minQuantity: 1,
    maxQuantity: null,
    discountType: "fixed",
    discountValue: 5,
    discountTiers: [],
  },
];

/**
 * Template descriptions explain a template to the merchant. Older versions
 * copied them into the bundle's description, where shoppers would see stale
 * text such as "10% off" after the discount was changed.
 */
export function isTemplateDescription(text: string | null | undefined) {
  const value = String(text ?? "").trim();
  return value !== "" && BUNDLE_TEMPLATES.some((t) => t.description === value);
}

export function applyBundleTemplate(key: string | null): BundleState {
  const template = BUNDLE_TEMPLATES.find((entry) => entry.key === key);
  if (!template) {
    return {
      title: "",
      description: "",
      type: "fixed",
      status: "draft",
      minQuantity: 1,
      maxQuantity: null,
      maxPerItem: null,
      discountType: "none",
      discountValue: null,
      discountTiers: [],
      widgetStyle: "card",
      accentColor: DEFAULT_ACCENT,
      layout: "builder",
      startsAt: null,
      endsAt: null,
      items: [],
    };
  }

  return {
    title: template.title,
    // shoppers see the offer worked out from the discount instead
    description: "",
    type: template.type,
    status: "draft",
    minQuantity: template.minQuantity,
    maxQuantity: template.maxQuantity,
    maxPerItem: null,
    discountType: template.discountType,
    discountValue: template.discountValue,
    discountTiers: template.discountTiers.map((tier) => ({ ...tier })),
    widgetStyle: template.key === "tiered" ? "tiers" : "card",
    accentColor: DEFAULT_ACCENT,
    layout: "builder",
    startsAt: null,
    endsAt: null,
    items: [],
  };
}
