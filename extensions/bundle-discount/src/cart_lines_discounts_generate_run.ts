import {
  DiscountClass,
  ProductDiscountSelectionStrategy,
  type CartInput,
  type CartLinesDiscountsGenerateRunResult,
  type ProductDiscountCandidate,
} from "../generated/api";

type Operation = CartLinesDiscountsGenerateRunResult["operations"][number];

type Tier = { minQuantity: number; percentage: number };

type BundleDiscountConfig = {
  discountType: "percentage" | "fixed" | "tiered" | "dynamic";
  percentage?: number;
  fixedAmount?: number;
  // final bundle price for the "dynamic" discount type
  bundlePrice?: number;
  tiers?: Tier[];
  productIds?: string[];
  variantIds?: string[];
  message?: string;
};

function toNumber(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function parseConfig(raw: unknown): BundleDiscountConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const cfg = raw as Record<string, unknown>;
  const type = cfg.discountType;
  if (
    type !== "percentage" &&
    type !== "fixed" &&
    type !== "tiered" &&
    type !== "dynamic"
  ) {
    return null;
  }

  const tiers: Tier[] = Array.isArray(cfg.tiers)
    ? cfg.tiers
        .map((tier) => {
          if (!tier || typeof tier !== "object") return null;
          const t = tier as Record<string, unknown>;
          const minQuantity = toNumber(t.minQuantity);
          const percentage = toNumber(t.percentage);
          if (minQuantity === undefined || percentage === undefined) return null;
          return { minQuantity, percentage };
        })
        .filter((tier): tier is Tier => tier !== null)
    : [];

  const ids = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

  return {
    discountType: type,
    percentage: toNumber(cfg.percentage),
    fixedAmount: toNumber(cfg.fixedAmount),
    bundlePrice: toNumber(cfg.bundlePrice),
    tiers,
    productIds: ids(cfg.productIds),
    variantIds: ids(cfg.variantIds),
    message: typeof cfg.message === "string" ? cfg.message : undefined,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function cartLinesDiscountsGenerateRun(
  input: CartInput,
): CartLinesDiscountsGenerateRunResult {
  const lines = input.cart.lines;
  if (!lines.length) {
    return { operations: [] };
  }

  if (!input.discount.discountClasses.includes(DiscountClass.Product)) {
    return { operations: [] };
  }

  const config = parseConfig(input.discount.metafield?.jsonValue);
  if (!config) {
    return { operations: [] };
  }

  const variantIds = new Set(config.variantIds ?? []);
  const productIds = new Set(config.productIds ?? []);

  const matched = lines
    .map((line) => {
      const groupId = line.bundleGroup?.value;
      if (!groupId) return null;
      const merchandise = line.merchandise;
      if (!("product" in merchandise)) return null;
      const isVariant = variantIds.has(merchandise.id);
      const isProduct = productIds.has(merchandise.product.id);
      if (!isVariant && !isProduct) return null;
      return {
        id: line.id,
        groupId,
        // Merged bundle lines have quantity 1; _bundle_qty holds the item count.
        quantity: Math.max(
          line.quantity,
          Math.trunc(Number(line.bundleQty?.value)) || 0,
        ),
        subtotal: Number(line.cost.subtotalAmount.amount) || 0,
      };
    })
    .filter(
      (line): line is {
        id: string;
        groupId: string;
        quantity: number;
        subtotal: number;
      } => line !== null,
    );

  if (!matched.length) {
    return { operations: [] };
  }

  const operations: Operation[] = [];

  if (config.discountType === "percentage") {
    const percentage = clamp(config.percentage ?? 0, 0, 100);
    if (percentage <= 0) return { operations: [] };

    operations.push({
      productDiscountsAdd: {
        candidates: matched.map((line) => ({
          message: config.message ?? `Save ${percentage}% on this bundle`,
          targets: [{ cartLine: { id: line.id } }],
          value: { percentage: { value: String(percentage) } },
        })),
        selectionStrategy: ProductDiscountSelectionStrategy.All,
      },
    });
    return { operations };
  }

  if (config.discountType === "tiered") {
    const totalQuantity = matched.reduce((sum, line) => sum + line.quantity, 0);
    const eligibleTier = (config.tiers ?? [])
      .filter((tier) => totalQuantity >= tier.minQuantity)
      .sort((a, b) => b.minQuantity - a.minQuantity)[0];

    if (!eligibleTier) return { operations: [] };
    const percentage = clamp(eligibleTier.percentage, 0, 100);
    if (percentage <= 0) return { operations: [] };

    operations.push({
      productDiscountsAdd: {
        candidates: matched.map((line) => ({
          message:
            config.message ??
            `Buy ${eligibleTier.minQuantity}+ and save ${percentage}%`,
          targets: [{ cartLine: { id: line.id } }],
          value: { percentage: { value: String(percentage) } },
        })),
        selectionStrategy: ProductDiscountSelectionStrategy.All,
      },
    });
    return { operations };
  }

  if (config.discountType === "dynamic") {
    const bundlePrice = config.bundlePrice ?? 0;
    if (bundlePrice <= 0) return { operations: [] };

    // Group matched lines by bundle purchase. Each add-to-cart creates its own
    // group, so one group represents one bundle set. The discount is the
    // difference between the set's regular total and the fixed bundle price.
    const groups = new Map<string, { id: string; subtotal: number }[]>();
    for (const line of matched) {
      const list = groups.get(line.groupId) ?? [];
      list.push({ id: line.id, subtotal: line.subtotal });
      groups.set(line.groupId, list);
    }

    const candidates: ProductDiscountCandidate[] = [];
    for (const groupLines of groups.values()) {
      const groupSubtotal = round2(
        groupLines.reduce((sum, line) => sum + line.subtotal, 0),
      );
      const discount = round2(groupSubtotal - bundlePrice);
      if (discount <= 0) continue;

      let remaining = discount;
      groupLines.forEach((line, index) => {
        const isLast = index === groupLines.length - 1;
        const share = isLast
          ? remaining
          : Math.min(
              round2(
                groupSubtotal > 0
                  ? discount * (line.subtotal / groupSubtotal)
                  : 0,
              ),
              line.subtotal,
            );
        remaining = round2(remaining - share);
        candidates.push({
          message: config.message ?? "Bundle discount applied",
          targets: [{ cartLine: { id: line.id } }],
          value: {
            fixedAmount: {
              amount: String(round2(share)),
              appliesToEachItem: false,
            },
          },
        });
      });
    }

    if (!candidates.length) return { operations: [] };

    operations.push({
      productDiscountsAdd: {
        candidates,
        selectionStrategy: ProductDiscountSelectionStrategy.All,
      },
    });

    return { operations };
  }

  const totalSubtotal = matched.reduce((sum, line) => sum + line.subtotal, 0);
  const fixedAmount = Math.min(config.fixedAmount ?? 0, totalSubtotal);
  if (fixedAmount <= 0) return { operations: [] };

  let remaining = round2(fixedAmount);
  const candidates = matched.map((line, index) => {
    const isLast = index === matched.length - 1;
    const share = isLast
      ? remaining
      : Math.min(
          round2(totalSubtotal > 0 ? fixedAmount * (line.subtotal / totalSubtotal) : 0),
          line.subtotal,
        );
    remaining = round2(remaining - share);
    return {
      message: config.message ?? "Bundle discount applied",
      targets: [{ cartLine: { id: line.id } }],
      value: {
        fixedAmount: {
          amount: String(round2(share)),
          appliesToEachItem: false,
        },
      },
    };
  });

  operations.push({
    productDiscountsAdd: {
      candidates,
      selectionStrategy: ProductDiscountSelectionStrategy.All,
    },
  });

  return { operations };
}
