import { describe, test, expect } from "vitest";
import { cartTransformRun } from "../src/cart_transform_run";

const PARENT = "gid://shopify/ProductVariant/parent";

function line(id, quantity, { group, parent, title, merchandiseId } = {}) {
  return {
    id: `gid://shopify/CartLine/${id}`,
    quantity,
    merchandise: {
      __typename: "ProductVariant",
      id: merchandiseId ?? `gid://shopify/ProductVariant/${id}`,
      product: { __typename: "Product", id: `gid://shopify/Product/${id}` },
    },
    bundleGroup: { __typename: "Attribute", value: group ?? null },
    bundleParent: { __typename: "Attribute", value: parent ?? null },
    bundleTitle: { __typename: "Attribute", value: title ?? null },
  };
}

describe("bundle cart transform function", () => {
  test("merges grouped lines into a parent bundle line", () => {
    const result = cartTransformRun({
      cart: {
        lines: [
          line(1, 1, { group: "g1", parent: PARENT, title: "Starter Pack" }),
          line(2, 2, { group: "g1", parent: PARENT, title: "Starter Pack" }),
        ],
      },
    });

    expect(result.operations).toHaveLength(1);
    const merge = result.operations[0].linesMerge;
    expect(merge.parentVariantId).toBe(PARENT);
    expect(merge.cartLines).toHaveLength(2);
    expect(merge.title).toBe("Starter Pack");
    expect(merge.attributes).toContainEqual({
      key: "_bundle_group",
      value: "g1",
    });
  });

  test("leaves lines without a bundle group untouched", () => {
    const result = cartTransformRun({
      cart: { lines: [line(1, 1), line(2, 1, { group: "g1" })] },
    });
    expect(result.operations).toEqual([]);
  });

  test("skips groups with no parent variant", () => {
    const result = cartTransformRun({
      cart: { lines: [line(1, 1, { group: "g1" })] },
    });
    expect(result.operations).toEqual([]);
  });

  test("merges when the parent variant is also one of the component lines", () => {
    const result = cartTransformRun({
      cart: {
        lines: [
          line(1, 1, {
            group: "g1",
            parent: PARENT,
            merchandiseId: PARENT,
          }),
          line(2, 1, { group: "g1", parent: PARENT }),
        ],
      },
    });
    expect(result.operations).toHaveLength(1);
    const merge = result.operations[0].linesMerge;
    expect(merge.parentVariantId).toBe(PARENT);
    expect(merge.cartLines).toHaveLength(2);
  });
});
