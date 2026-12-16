// Shopper-facing wording and price maths for a bundle.
// Keep in step with offerLine, tierRows, totals and update() in
// extensions/bundle-widget/assets/bundle-widget.js, which cannot import this.

import type { BundleState } from "../components/BundleForm";

export type PricedBundle = Pick<
  BundleState,
  | "type"
  | "minQuantity"
  | "maxQuantity"
  | "discountType"
  | "discountValue"
  | "discountTiers"
>;

export type Money = (value: number) => string;

export const plainMoney: Money = (value) =>
  value.toLocaleString(undefined, {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });

export function sortedTiers(bundle: PricedBundle) {
  if (bundle.discountType !== "tiered") return [];
  return bundle.discountTiers
    .filter((t) => t.minQuantity > 0 && t.percentage > 0)
    .slice()
    .sort((a, b) => a.minQuantity - b.minQuantity);
}

/** The line under the bundle title, e.g. "Pick 3 to save 10%, or 5 to save 15%". */
export function offerLine(
  bundle: PricedBundle,
  itemCount: number,
  money: Money = plainMoney,
): string {
  const isMix = bundle.type === "mix_and_match";
  const value = Number(bundle.discountValue) || 0;
  const min = Math.max(1, bundle.minQuantity || 1);
  const tiers = sortedTiers(bundle);

  if (tiers.length) {
    const verb = isMix ? "Pick" : "Buy";
    return tiers
      .map(
        (t, i) =>
          `${i === 0 ? `${verb} ` : ""}${t.minQuantity} to save ${t.percentage}%`,
      )
      .join(", or ");
  }
  if (bundle.discountType === "percentage" && value > 0) {
    if (!isMix) return `Buy these together and save ${value}%`;
    return min > 1
      ? `Pick ${min} or more items to save ${value}%`
      : `Save ${value}% on every item you pick`;
  }
  if (bundle.discountType === "fixed" && value > 0) {
    if (!isMix) return `Buy these together and save ${money(value)}`;
    return min > 1
      ? `Pick ${min} or more items and get ${money(value)} off`
      : `Get ${money(value)} off your box`;
  }
  if (bundle.discountType === "dynamic" && value > 0) {
    return isMix
      ? `Pick any ${min} items for ${money(value)}`
      : `Get all ${itemCount} for ${money(value)}`;
  }
  return isMix ? "Choose your own items" : "Buy these together";
}

/** The pill next to the title. */
export function badgeText(bundle: PricedBundle, money: Money = plainMoney) {
  const value = Number(bundle.discountValue) || 0;
  const tiers = sortedTiers(bundle);
  if (tiers.length) {
    const best = Math.max(...tiers.map((t) => t.percentage));
    return `${tiers.length > 1 ? "Save up to" : "Save"} ${best}%`;
  }
  if (!(value > 0)) return "";
  if (bundle.discountType === "percentage") return `Save ${value}%`;
  if (bundle.discountType === "fixed") return `${money(value)} off`;
  if (bundle.discountType === "dynamic") return `For ${money(value)}`;
  return "";
}

/** Rows for the "Discount tiers" widget style. */
export function tierRows(
  bundle: PricedBundle,
  itemCount: number,
  money: Money = plainMoney,
) {
  const isMix = bundle.type === "mix_and_match";
  const value = Number(bundle.discountValue) || 0;
  const min = Math.max(1, bundle.minQuantity || 1);
  const tiers = sortedTiers(bundle);
  if (tiers.length) {
    return tiers.map((t) => ({
      label: `${t.minQuantity} items`,
      value: `${t.percentage}% off`,
    }));
  }
  if (!(value > 0)) return [];
  const label = !isMix
    ? "Whole bundle"
    : min > 1
      ? `${min}+ items`
      : "Every item";
  if (bundle.discountType === "percentage") return [{ label, value: `${value}% off` }];
  if (bundle.discountType === "fixed") return [{ label, value: `${money(value)} off` }];
  if (bundle.discountType === "dynamic") {
    return [
      {
        label: isMix ? `Any ${min} items` : `All ${itemCount} items`,
        value: money(value),
      },
    ];
  }
  return [];
}

export function priceBundle(
  bundle: PricedBundle,
  lines: { price: number; qty: number }[],
) {
  let count = 0;
  let subtotal = 0;
  for (const line of lines) {
    count += line.qty;
    subtotal += (Number.isFinite(line.price) ? line.price : 0) * line.qty;
  }
  const value = Number(bundle.discountValue) || 0;
  const reached =
    bundle.type !== "mix_and_match" || count >= (bundle.minQuantity || 1);

  let percent = 0;
  let discount = 0;
  if (bundle.discountType === "tiered") {
    for (const tier of sortedTiers(bundle)) {
      if (count >= tier.minQuantity) percent = tier.percentage;
    }
    discount = (subtotal * percent) / 100;
  } else if (reached && bundle.discountType === "percentage") {
    percent = value;
    discount = (subtotal * percent) / 100;
  } else if (reached && bundle.discountType === "fixed") {
    discount = Math.min(value, subtotal);
  } else if (reached && bundle.discountType === "dynamic" && value > 0) {
    discount = Math.max(0, subtotal - value);
  }
  discount = Math.round(discount * 100) / 100;
  subtotal = Math.round(subtotal * 100) / 100;
  const total = Math.round((subtotal - discount) * 100) / 100;
  return { count, subtotal, percent, discount, total };
}

/** Progress for a mix-and-match box. */
export function boxProgress(bundle: PricedBundle, count: number) {
  const max = bundle.maxQuantity || 0;
  const min = bundle.minQuantity || 1;
  const tiers = sortedTiers(bundle);
  const topTier = tiers.length ? tiers[tiers.length - 1].minQuantity : 0;
  const goal = max || topTier || min;
  const full = max > 0 && count >= max;

  let current: (typeof tiers)[number] | null = null;
  let next: (typeof tiers)[number] | null = null;
  for (const tier of tiers) {
    if (count >= tier.minQuantity) current = tier;
    else if (!next) next = tier;
  }

  let message = "";
  if (next) {
    message =
      (current ? `${current.percentage}% off unlocked. ` : "") +
      `Add ${next.minQuantity - count} more ` +
      (current ? "for " : "to unlock ") +
      `${next.percentage}% off`;
  } else if (current) {
    message = `${current.percentage}% off unlocked`;
  } else if (count < min) {
    message = `Add ${min - count} more to complete your box`;
  }

  return {
    goal,
    full,
    pct: Math.min(100, goal ? (count / goal) * 100 : 0),
    countText:
      max || count < goal
        ? `${count} of ${goal} picked`
        : `${count} ${count === 1 ? "item" : "items"} picked`,
    message,
  };
}

/**
 * How many of one product a shopper may pick: the lower of the bundle's
 * "max of each product" and the product's own max. 0 means no limit.
 */
export function itemCap(
  maxPerItem: number | null | undefined,
  itemMax: number | null | undefined,
): number {
  const caps = [maxPerItem, itemMax].filter(
    (n): n is number => typeof n === "number" && n > 0,
  );
  return caps.length ? Math.min(...caps) : 0;
}

/** The most items a shopper can put in a mix-and-match box, or Infinity. */
export function pickableTotal(
  bundle: Pick<BundleState, "maxQuantity" | "maxPerItem" | "items">,
): number {
  let total = 0;
  for (const item of bundle.items) {
    const cap = itemCap(bundle.maxPerItem, item.maxQuantity);
    if (!cap) {
      total = Infinity;
      break;
    }
    total += cap;
  }
  return bundle.maxQuantity ? Math.min(total, bundle.maxQuantity) : total;
}
