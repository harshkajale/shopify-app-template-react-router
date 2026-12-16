import { describe, test, expect } from "vitest";
import { cartLinesDiscountsGenerateRun } from "../src/cart_lines_discounts_generate_run";
import { DiscountClass } from "../generated/api";

function line(id, quantity, amount, group = "g1") {
  return {
    id: `gid://shopify/CartLine/${id}`,
    quantity,
    cost: { subtotalAmount: { amount: String(amount) } },
    merchandise: {
      __typename: "ProductVariant",
      id: `gid://shopify/ProductVariant/${id}`,
      product: { __typename: "Product", id: `gid://shopify/Product/${id}` },
    },
    bundleGroup: { __typename: "Attribute", value: group ?? null },
  };
}

function makeInput(lines, config) {
  return {
    cart: { lines },
    discount: {
      discountClasses: [DiscountClass.Product],
      metafield: { __typename: "Metafield", jsonValue: config },
    },
  };
}

const ids = (...ids) => ({
  productIds: ids.map((id) => `gid://shopify/Product/${id}`),
  variantIds: ids.map((id) => `gid://shopify/ProductVariant/${id}`),
});

describe("bundle discount function", () => {
  test("returns nothing without config", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput([line(1, 1, 10)], null),
    );
    expect(result.operations).toEqual([]);
  });

  test("applies a percentage discount to every bundle line", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput([line(1, 1, 10), line(2, 2, 20)], {
        ...ids(1, 2),
        discountType: "percentage",
        percentage: 10,
      }),
    );

    expect(result.operations).toHaveLength(1);
    const candidates = result.operations[0].productDiscountsAdd.candidates;
    expect(candidates).toHaveLength(2);
    for (const candidate of candidates) {
      expect(candidate.value.percentage.value).toBe("10");
    }
  });

  test("distributes a fixed discount across bundle lines", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput([line(1, 1, 50), line(2, 1, 50)], {
        ...ids(1, 2),
        discountType: "fixed",
        fixedAmount: 5,
      }),
    );

    const candidates = result.operations[0].productDiscountsAdd.candidates;
    const total = candidates.reduce(
      (sum, candidate) => sum + Number(candidate.value.fixedAmount.amount),
      0,
    );
    expect(candidates).toHaveLength(2);
    expect(total).toBeCloseTo(5, 2);
  });

  test("uses the highest tier the cart qualifies for", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput([line(1, 2, 10), line(2, 3, 10)], {
        ...ids(1, 2),
        discountType: "tiered",
        tiers: [
          { minQuantity: 3, percentage: 5 },
          { minQuantity: 5, percentage: 10 },
        ],
      }),
    );

    const candidates = result.operations[0].productDiscountsAdd.candidates;
    expect(candidates).toHaveLength(2);
    for (const candidate of candidates) {
      expect(candidate.value.percentage.value).toBe("10");
    }
  });

  test("ignores carts with no matching products", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput([line(9, 1, 10)], {
        ...ids(1),
        discountType: "percentage",
        percentage: 10,
      }),
    );
    expect(result.operations).toEqual([]);
  });

  test("ignores matching products that are not part of a bundle", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput([line(1, 1, 10, null)], {
        ...ids(1),
        discountType: "percentage",
        percentage: 10,
      }),
    );
    expect(result.operations).toEqual([]);
  });

  test("applies a dynamic discount as products total minus bundle price", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput(
        [
          line(1, 1, 500, "g1"),
          line(2, 1, 400, "g1"),
          line(3, 1, 300, "g1"),
        ],
        {
          ...ids(1, 2, 3),
          discountType: "dynamic",
          bundlePrice: 999,
        },
      ),
    );

    const candidates = result.operations[0].productDiscountsAdd.candidates;
    const total = candidates.reduce(
      (sum, candidate) => sum + Number(candidate.value.fixedAmount.amount),
      0,
    );
    expect(candidates).toHaveLength(3);
    expect(total).toBeCloseTo(201, 2);
  });

  test("applies a dynamic discount once per bundle group", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput(
        [
          line(1, 1, 600, "g1"),
          line(2, 1, 600, "g1"),
          line(3, 1, 600, "g2"),
          line(4, 1, 600, "g2"),
        ],
        {
          ...ids(1, 2, 3, 4),
          discountType: "dynamic",
          bundlePrice: 999,
        },
      ),
    );

    const candidates = result.operations[0].productDiscountsAdd.candidates;
    const total = candidates.reduce(
      (sum, candidate) => sum + Number(candidate.value.fixedAmount.amount),
      0,
    );
    expect(total).toBeCloseTo(402, 2);
  });

  test("skips the dynamic discount when the bundle price is not cheaper", () => {
    const result = cartLinesDiscountsGenerateRun(
      makeInput([line(1, 1, 500, "g1")], {
        ...ids(1),
        discountType: "dynamic",
        bundlePrice: 999,
      }),
    );
    expect(result.operations).toEqual([]);
  });
});
