import type {
  CartTransformRunInput,
  CartTransformRunResult,
} from "../generated/api";

export const BUNDLE_GROUP_ATTRIBUTE = "_bundle_group";
export const BUNDLE_QTY_ATTRIBUTE = "_bundle_qty";
export const BUNDLE_PARENT_ATTRIBUTE = "_bundle_parent_variant";

type GroupedLine = { cartLineId: string; quantity: number };

type BundleGroup = {
  id: string;
  parentVariantId?: string;
  title?: string;
  lines: GroupedLine[];
};

export function cartTransformRun(
  input: CartTransformRunInput,
): CartTransformRunResult {
  const groups = new Map<string, BundleGroup>();

  for (const line of input.cart.lines) {
    const groupId = line.bundleGroup?.value;
    if (!groupId) continue;

    let group = groups.get(groupId);
    if (!group) {
      group = { id: groupId, lines: [] };
      groups.set(groupId, group);
    }

    const parentVariantId = line.bundleParent?.value;
    if (parentVariantId && !group.parentVariantId) {
      group.parentVariantId = parentVariantId;
    }

    const title = line.bundleTitle?.value;
    if (title && !group.title) {
      group.title = title;
    }

    group.lines.push({ cartLineId: line.id, quantity: line.quantity });
  }

  const operations: CartTransformRunResult["operations"] = [];

  for (const group of groups.values()) {
    if (!group.parentVariantId) continue;
    if (group.lines.length === 0) continue;

    operations.push({
      linesMerge: {
        parentVariantId: group.parentVariantId,
        cartLines: group.lines,
        attributes: [
          { key: BUNDLE_GROUP_ATTRIBUTE, value: group.id },
          {
            // Merging collapses the components into one line (quantity 1), so
            // keep the real item count for quantity-based (tiered) discounts.
            key: BUNDLE_QTY_ATTRIBUTE,
            value: String(
              group.lines.reduce((sum, line) => sum + line.quantity, 0),
            ),
          },
        ],
        ...(group.title ? { title: group.title } : {}),
      },
    });
  }

  return { operations };
}
