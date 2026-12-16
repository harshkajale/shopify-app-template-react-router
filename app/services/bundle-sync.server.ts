import prisma from "../db.server";

export const DISCOUNT_FUNCTION_HANDLE = "bundle-discount";
export const CART_TRANSFORM_FUNCTION_HANDLE = "bundle-cart-transform";

export const DISCOUNT_METAFIELD_NAMESPACE = "$app";
export const DISCOUNT_METAFIELD_KEY = "bundle-discount-config";

type AdminGraphql = {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
};

export type DiscountTier = { minQuantity: number; percentage: number };

export type SyncedBundle = {
  id: string;
  title: string;
  status: string;
  discountType: string;
  discountValue: number | null;
  discountTiers: string | null;
  automaticDiscountId: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  items: { productId: string; variantId: string | null }[];
};

export type BundleDiscountConfig = {
  bundleId: string;
  bundleTitle: string;
  discountType: "percentage" | "fixed" | "tiered" | "dynamic";
  percentage?: number;
  fixedAmount?: number;
  // final bundle price; discount = bundle total - bundlePrice
  bundlePrice?: number;
  tiers?: DiscountTier[];
  productIds: string[];
  variantIds: string[];
  message: string;
};

type DiscountUserError = { field?: string[] | null; message: string };

type DiscountMutationResult = {
  automaticAppDiscount?: { discountId: string } | null;
  userErrors: DiscountUserError[];
};

const CREATE_DISCOUNT_MUTATION = `#graphql
  mutation CreateBundleDiscount($automaticAppDiscount: DiscountAutomaticAppInput!) {
    discountAutomaticAppCreate(automaticAppDiscount: $automaticAppDiscount) {
      automaticAppDiscount { discountId title status }
      userErrors { field message }
    }
  }
`;

const UPDATE_DISCOUNT_MUTATION = `#graphql
  mutation UpdateBundleDiscount($id: ID!, $automaticAppDiscount: DiscountAutomaticAppInput!) {
    discountAutomaticAppUpdate(id: $id, automaticAppDiscount: $automaticAppDiscount) {
      automaticAppDiscount { discountId title status }
      userErrors { field message }
    }
  }
`;

const DELETE_DISCOUNT_MUTATION = `#graphql
  mutation DeleteBundleDiscount($id: ID!) {
    discountAutomaticDelete(id: $id) {
      deletedAutomaticDiscountId
      userErrors { field message }
    }
  }
`;

const CART_TRANSFORM_CREATE_MUTATION = `#graphql
  mutation CreateBundleCartTransform($functionHandle: String!) {
    cartTransformCreate(functionHandle: $functionHandle) {
      cartTransform { id functionId }
      userErrors { field message code }
    }
  }
`;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function uniqueStrings(values: (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => !!v))];
}

export function parseDiscountTiers(raw: string | null): DiscountTier[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  return parsed
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const record = entry as Record<string, unknown>;
      const minQuantity = Math.trunc(Number(record.minQuantity));
      const percentage = Number(record.percentage);
      if (!Number.isFinite(minQuantity) || !Number.isFinite(percentage)) {
        return null;
      }
      return {
        minQuantity: Math.max(1, minQuantity),
        percentage: clamp(percentage, 0, 100),
      };
    })
    .filter((tier): tier is DiscountTier => tier !== null)
    .sort((a, b) => a.minQuantity - b.minQuantity);
}

export function buildDiscountConfig(
  bundle: SyncedBundle,
): BundleDiscountConfig | null {
  const type = bundle.discountType;
  if (
    type !== "percentage" &&
    type !== "fixed" &&
    type !== "tiered" &&
    type !== "dynamic"
  ) {
    return null;
  }

  const productIds = uniqueStrings(bundle.items.map((item) => item.productId));
  const variantIds = uniqueStrings(bundle.items.map((item) => item.variantId));

  if (productIds.length === 0 && variantIds.length === 0) {
    return null;
  }

  const config: BundleDiscountConfig = {
    bundleId: bundle.id,
    bundleTitle: bundle.title,
    discountType: type,
    productIds,
    variantIds,
    message: `Bundle savings: ${bundle.title}`,
  };

  if (type === "percentage") {
    const percentage = round2(clamp(bundle.discountValue ?? 0, 0, 100));
    if (percentage <= 0) return null;
    config.percentage = percentage;
  } else if (type === "fixed") {
    const fixedAmount = round2(Math.max(bundle.discountValue ?? 0, 0));
    if (fixedAmount <= 0) return null;
    config.fixedAmount = fixedAmount;
  } else if (type === "tiered") {
    const tiers = parseDiscountTiers(bundle.discountTiers);
    const validTiers = tiers.filter((tier) => tier.percentage > 0);
    if (validTiers.length === 0) return null;
    config.tiers = validTiers;
  } else {
    // dynamic: store owner sets the final bundle price, the function computes
    // the discount as (regular bundle total - final bundle price).
    const bundlePrice = round2(Math.max(bundle.discountValue ?? 0, 0));
    if (bundlePrice <= 0) return null;
    config.bundlePrice = bundlePrice;
  }

  return config;
}

function firstError(errors: DiscountUserError[]): string | null {
  if (!errors.length) return null;
  const message = errors
    .map((error) => error.message)
    .filter(Boolean)
    .join("; ");
  return message || "Shopify rejected the discount.";
}

export type DiscountSyncResult =
  | { ok: true; discountId: string | null }
  | { ok: false; error: string };

export async function syncBundleDiscount(
  admin: AdminGraphql,
  bundle: SyncedBundle,
): Promise<DiscountSyncResult> {
  // only an active bundle may have a live discount
  const config =
    bundle.status === "active" ? buildDiscountConfig(bundle) : null;

  if (!config) {
    if (bundle.automaticDiscountId) {
      const error = await deleteAutomaticDiscount(
        admin,
        bundle.automaticDiscountId,
      );
      // keep the discount id so that the removal can be retried
      if (error) return { ok: false, error };
    }
    return { ok: true, discountId: null };
  }

  const input = {
    title: `Bundle discount: ${bundle.title}`,
    functionHandle: DISCOUNT_FUNCTION_HANDLE,
    startsAt: (bundle.startsAt ?? new Date()).toISOString(),
    ...(bundle.endsAt ? { endsAt: bundle.endsAt.toISOString() } : {}),
    combinesWith: {
      orderDiscounts: true,
      productDiscounts: false,
      shippingDiscounts: false,
    },
    metafields: [
      {
        namespace: DISCOUNT_METAFIELD_NAMESPACE,
        key: DISCOUNT_METAFIELD_KEY,
        type: "json",
        value: JSON.stringify(config),
      },
    ],
  };

  const isUpdate = Boolean(bundle.automaticDiscountId);
  const response = await admin.graphql(
    isUpdate ? UPDATE_DISCOUNT_MUTATION : CREATE_DISCOUNT_MUTATION,
    {
      variables: isUpdate
        ? { id: bundle.automaticDiscountId, automaticAppDiscount: input }
        : { automaticAppDiscount: input },
    },
  );

  const json = (await response.json()) as {
    data?: {
      discountAutomaticAppCreate?: DiscountMutationResult;
      discountAutomaticAppUpdate?: DiscountMutationResult;
    };
  };

  const payload = isUpdate
    ? json.data?.discountAutomaticAppUpdate
    : json.data?.discountAutomaticAppCreate;

  if (!payload) {
    return { ok: false, error: "No response from Shopify." };
  }

  const error = firstError(payload.userErrors ?? []);
  if (error) {
    return { ok: false, error };
  }

  return {
    ok: true,
    discountId: payload.automaticAppDiscount?.discountId ?? null,
  };
}

export async function deleteAutomaticDiscount(
  admin: AdminGraphql,
  discountId: string,
): Promise<string | null> {
  const response = await admin.graphql(DELETE_DISCOUNT_MUTATION, {
    variables: { id: discountId },
  });
  const json = (await response.json()) as {
    data?: { discountAutomaticDelete?: { userErrors: DiscountUserError[] } };
  };
  const payload = json.data?.discountAutomaticDelete;
  if (!payload) return "No response from Shopify.";
  // a discount that is already gone needs no removal
  return firstError(
    payload.userErrors.filter(
      (error) => !/not exist|not found/i.test(error.message),
    ),
  );
}

export type BulkSyncResult = {
  synced: number;
  failed: number;
  errors: string[];
  transformError?: string;
};

export async function syncAllActiveBundles(
  admin: AdminGraphql,
  shop: string,
): Promise<BulkSyncResult> {
  const transform = await ensureCartTransform(admin);

  const bundles = await prisma.bundle.findMany({
    where: {
      shop,
      status: "active",
      discountType: { in: ["percentage", "fixed", "tiered", "dynamic"] },
    },
    include: { items: true },
    orderBy: { updatedAt: "desc" },
  });

  let synced = 0;
  let failed = 0;
  const errors: string[] = [];

  // remove discounts left behind by bundles that are no longer active
  const inactive = await prisma.bundle.findMany({
    where: {
      shop,
      status: { not: "active" },
      automaticDiscountId: { not: null },
    },
    include: { items: true },
  });
  for (const bundle of inactive) {
    const result = await syncBundleDiscount(admin, bundle);
    if (result.ok) {
      await prisma.bundle.update({
        where: { id: bundle.id },
        data: { automaticDiscountId: null },
      });
    } else {
      failed += 1;
      errors.push(`${bundle.title}: ${result.error}`);
    }
  }

  for (const bundle of bundles) {
    const result = await syncBundleDiscount(admin, bundle);
    if (result.ok) {
      synced += 1;
      await prisma.bundle.update({
        where: { id: bundle.id },
        data: { automaticDiscountId: result.discountId },
      });
    } else {
      failed += 1;
      errors.push(`${bundle.title}: ${result.error}`);
    }
  }

  return {
    synced,
    failed,
    errors,
    transformError: transform.ok ? undefined : transform.error,
  };
}

export type CartTransformResult =
  | { ok: true; cartTransformId: string | null }
  | { ok: false; error: string };

export async function ensureCartTransform(
  admin: AdminGraphql,
): Promise<CartTransformResult> {
  const response = await admin.graphql(CART_TRANSFORM_CREATE_MUTATION, {
    variables: { functionHandle: CART_TRANSFORM_FUNCTION_HANDLE },
  });

  const json = (await response.json()) as {
    data?: {
      cartTransformCreate?: {
        cartTransform?: { id: string } | null;
        userErrors: { message: string; code?: string | null }[];
      };
    };
  };

  const payload = json.data?.cartTransformCreate;
  if (!payload) {
    return { ok: false, error: "No response from Shopify." };
  }

  const errors = payload.userErrors ?? [];
  if (errors.length === 0) {
    return { ok: true, cartTransformId: payload.cartTransform?.id ?? null };
  }

  const alreadyExists = errors.every((error) =>
    /already|exists|taken/i.test(`${error.code ?? ""} ${error.message}`),
  );
  if (alreadyExists) {
    return { ok: true, cartTransformId: null };
  }

  return {
    ok: false,
    error: errors.map((error) => error.message).join("; "),
  };
}
