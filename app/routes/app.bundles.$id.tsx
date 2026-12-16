import type {
  ActionFunctionArgs,
  HeadersFunction,
  LinksFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import adminStyles from "../styles/admin.css?url";
import prisma from "../db.server";
import {
  parseDiscountTiers,
  syncBundleDiscount,
  ensureCartTransform,
  deleteAutomaticDiscount,
} from "../services/bundle-sync.server";
import {
  BundleForm,
  type BundleActionResult,
  type BundleDiscountType,
  type BundleState,
} from "../components/BundleForm";
import { applyBundleTemplate } from "../lib/bundle-templates";
import {
  fetchProductSnapshots,
  pickLiveItemFields,
  type ProductSnapshot,
} from "../services/product-sync.server";
import {
  LAYOUTS,
  WIDGET_STYLES,
  normalizeAccent,
  pickOption,
} from "../lib/widget-options";

function sanitizeInt(value: unknown, min: number): number {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, n);
}

function sanitizeDecimal(value: unknown, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(Math.max(n, min), max);
}

function sanitizeDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const VALID_STATUS = ["draft", "active", "archived"];
const VALID_DISCOUNT_TYPES: BundleDiscountType[] = [
  "none",
  "percentage",
  "fixed",
  "tiered",
  "dynamic",
];

// Keeps the Shopify discount in step with a saved bundle. The bundle is already
// saved at this point, so problems are returned as warnings, not thrown.
async function syncAfterSave(
  admin: Parameters<typeof syncBundleDiscount>[0],
  id: string,
): Promise<{ discountId?: string | null; warning?: string }> {
  const bundle = await prisma.bundle.findUnique({
    where: { id },
    include: { items: true },
  });
  if (!bundle) return {};

  const active = bundle.status === "active";
  // a bundle that was never live has nothing to create or update yet
  if (!active && !bundle.automaticDiscountId) return {};

  try {
    const transform = active ? await ensureCartTransform(admin) : null;
    const result = await syncBundleDiscount(admin, bundle);
    if (!result.ok) {
      return {
        warning: `Saved, but the Shopify discount could not be synced: ${result.error}`,
      };
    }
    await prisma.bundle.update({
      where: { id },
      data: { automaticDiscountId: result.discountId },
    });
    return {
      discountId: result.discountId,
      warning:
        transform && !transform.ok
          ? `Saved, but the cart transform could not be set up: ${transform.error}`
          : undefined,
    };
  } catch (error) {
    console.error("Bundle discount sync failed", error);
    return {
      warning:
        "Saved, but the Shopify discount could not be synced. Try the Sync button.",
    };
  }
}

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: adminStyles },
];

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);

  if (!params.id || params.id === "new") {
    const template = new URL(request.url).searchParams.get("template");
    return { bundle: null, initial: applyBundleTemplate(template) };
  }

  const bundle = await prisma.bundle.findFirst({
    where: { id: params.id, shop: session.shop },
    include: { items: { orderBy: { position: "asc" } } },
  });

  if (!bundle) {
    throw new Response("Bundle not found", { status: 404 });
  }

  // Show the latest product data in the editor even if a webhook sync is
  // still in flight, so saved prices always match Shopify.
  let liveSnapshots = new Map<string, ProductSnapshot>();
  const productIds = [...new Set(bundle.items.map((item) => item.productId))];
  if (productIds.length > 0) {
    try {
      liveSnapshots = await fetchProductSnapshots(admin, productIds);
    } catch {
      liveSnapshots = new Map();
    }
  }

  const initial: BundleState = {
    title: bundle.title,
    description: bundle.description ?? "",
    type: bundle.type === "mix_and_match" ? "mix_and_match" : "fixed",
    status: (VALID_STATUS.includes(bundle.status)
      ? bundle.status
      : "draft") as BundleState["status"],
    minQuantity: bundle.minQuantity,
    maxQuantity: bundle.maxQuantity,
    maxPerItem: bundle.maxPerItem ?? null,
    discountType: (VALID_DISCOUNT_TYPES.includes(
      bundle.discountType as BundleDiscountType,
    )
      ? bundle.discountType
      : "none") as BundleDiscountType,
    discountValue: bundle.discountValue ?? null,
    discountTiers: parseDiscountTiers(bundle.discountTiers),
    widgetStyle: pickOption(WIDGET_STYLES, bundle.widgetStyle),
    accentColor: normalizeAccent(bundle.accentColor),
    layout: pickOption(LAYOUTS, bundle.layout),
    startsAt: bundle.startsAt ? bundle.startsAt.toISOString() : null,
    endsAt: bundle.endsAt ? bundle.endsAt.toISOString() : null,
    items: bundle.items.map((item) => {
      const live = pickLiveItemFields(
        liveSnapshots.get(item.productId),
        item.variantId,
        {
          productTitle: item.productTitle,
          variantTitle: item.variantTitle,
          price: item.price,
          imageUrl: item.imageUrl,
        },
      );

      return {
        productId: item.productId,
        variantId: item.variantId,
        productTitle: live.productTitle ?? item.productTitle,
        variantTitle: live.variantTitle,
        imageUrl: live.imageUrl,
        price: live.price,
        quantity: item.quantity,
        minQuantity: item.minQuantity,
        maxQuantity: item.maxQuantity,
      };
    }),
  };

  return {
    bundle: {
      id: bundle.id,
      automaticDiscountId: bundle.automaticDiscountId,
    },
    initial,
  };
};

export const action = async ({
  request,
  params,
}: ActionFunctionArgs): Promise<BundleActionResult> => {
  const { session, admin } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "delete") {
    const id = String(formData.get("id") ?? "");
    const existing = await prisma.bundle.findFirst({
      where: { id, shop: session.shop },
      select: { automaticDiscountId: true },
    });
    if (existing?.automaticDiscountId) {
      await deleteAutomaticDiscount(admin, existing.automaticDiscountId);
    }
    await prisma.bundle.deleteMany({ where: { id, shop: session.shop } });
    return { ok: true, intent: "delete", deleted: true };
  }

  if (intent === "sync") {
    const id = String(formData.get("id") ?? "");
    const bundle = await prisma.bundle.findFirst({
      where: { id, shop: session.shop },
      include: { items: true },
    });
    if (!bundle) {
      return { ok: false, intent: "sync", error: "Bundle not found." };
    }

    const transform = await ensureCartTransform(admin);
    const result = await syncBundleDiscount(admin, bundle);

    if (!result.ok) {
      return { ok: false, intent: "sync", error: result.error };
    }

    await prisma.bundle.update({
      where: { id: bundle.id },
      data: { automaticDiscountId: result.discountId },
    });

    return {
      ok: true,
      intent: "sync",
      id: bundle.id,
      discountId: result.discountId,
      warning: transform.ok ? undefined : `Cart transform: ${transform.error}`,
    };
  }

  const raw = formData.get("payload");
  if (typeof raw !== "string") {
    return { ok: false, error: "Missing bundle data." };
  }

  let payload: BundleState;
  try {
    payload = JSON.parse(raw) as BundleState;
  } catch {
    return { ok: false, error: "Invalid bundle data." };
  }

  if (!payload.title || !payload.title.trim()) {
    return { ok: false, error: "Title is required." };
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return { ok: false, error: "Add at least one product to the bundle." };
  }

  const startsAt = sanitizeDate(payload.startsAt);
  const endsAt = sanitizeDate(payload.endsAt);
  if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) {
    return { ok: false, error: "End date must be after the start date." };
  }

  const discountType: BundleDiscountType = VALID_DISCOUNT_TYPES.includes(
    payload.discountType,
  )
    ? payload.discountType
    : "none";

  const discountValue =
    discountType === "percentage"
      ? sanitizeDecimal(payload.discountValue ?? 0, 0, 100)
      : discountType === "fixed" || discountType === "dynamic"
        ? sanitizeDecimal(
            payload.discountValue ?? 0,
            0,
            Number.MAX_SAFE_INTEGER,
          )
        : null;

  if (discountType === "dynamic" && (!discountValue || discountValue <= 0)) {
    return { ok: false, error: "Enter a final bundle price greater than 0." };
  }

  const tiers =
    discountType === "tiered" && Array.isArray(payload.discountTiers)
      ? payload.discountTiers
          .map((tier) => ({
            minQuantity: sanitizeInt(tier.minQuantity, 1),
            percentage: sanitizeDecimal(tier.percentage, 0, 100),
          }))
          .sort((a, b) => a.minQuantity - b.minQuantity)
      : [];

  const data = {
    title: payload.title.trim(),
    description: payload.description?.trim() || null,
    type: payload.type === "mix_and_match" ? "mix_and_match" : "fixed",
    status: VALID_STATUS.includes(payload.status) ? payload.status : "draft",
    minQuantity: sanitizeInt(payload.minQuantity, 1),
    maxQuantity:
      payload.maxQuantity == null ? null : sanitizeInt(payload.maxQuantity, 1),
    maxPerItem:
      payload.type !== "mix_and_match" || payload.maxPerItem == null
        ? null
        : sanitizeInt(payload.maxPerItem, 1),
    discountType,
    discountValue,
    discountTiers: tiers.length > 0 ? JSON.stringify(tiers) : null,
    widgetStyle: pickOption(WIDGET_STYLES, payload.widgetStyle),
    accentColor: normalizeAccent(payload.accentColor),
    layout: pickOption(LAYOUTS, payload.layout),
    startsAt,
    endsAt,
  };

  const items = payload.items.map((item, index) => ({
    productId: String(item.productId),
    variantId: item.variantId ? String(item.variantId) : null,
    productTitle: String(item.productTitle ?? ""),
    variantTitle: item.variantTitle ?? null,
    imageUrl: item.imageUrl ?? null,
    price: item.price ?? null,
    quantity: sanitizeInt(item.quantity, 1),
    minQuantity: sanitizeInt(item.minQuantity, 1),
    maxQuantity:
      item.maxQuantity == null ? null : sanitizeInt(item.maxQuantity, 1),
    position: index,
  }));

  const id = params.id && params.id !== "new" ? params.id : null;

  if (id) {
    const existing = await prisma.bundle.findFirst({
      where: { id, shop: session.shop },
      select: { id: true, automaticDiscountId: true },
    });
    if (!existing) {
      return { ok: false, error: "Bundle not found." };
    }
    await prisma.$transaction([
      prisma.bundleItem.deleteMany({ where: { bundleId: id } }),
      prisma.bundle.update({
        where: { id },
        data: { ...data, items: { create: items } },
      }),
    ]);

    const synced = await syncAfterSave(admin, id);
    return { ok: true, intent: "save", id, ...synced };
  }

  const created = await prisma.bundle.create({
    data: { ...data, shop: session.shop, items: { create: items } },
  });

  const synced = await syncAfterSave(admin, created.id);
  return { ok: true, intent: "save", id: created.id, ...synced };
};

export default function BundleEditor() {
  const { bundle, initial } = useLoaderData<typeof loader>();

  return (
    <BundleForm
      initial={initial as BundleState}
      bundleId={bundle?.id}
      automaticDiscountId={bundle?.automaticDiscountId ?? null}
    />
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
