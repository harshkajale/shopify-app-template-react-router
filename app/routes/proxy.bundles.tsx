import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { isTemplateDescription } from "../lib/bundle-templates";
import { itemCap } from "../lib/bundle-pricing";
import {
  fetchProductSnapshots,
  pickLiveItemFields,
  type ProductSnapshot,
} from "../services/product-sync.server";

type AppProxyAdmin = {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
};

function numericId(value: string | null): string | null {
  if (!value) return null;
  const match = /(\d+)\s*$/.exec(value);
  return match ? match[1] : value;
}

function parseTiers(
  raw: string | null,
): { minQuantity: number; percentage: number }[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((tier) => ({
        minQuantity: Number(tier?.minQuantity),
        percentage: Number(tier?.percentage),
      }))
      .filter(
        (tier) =>
          Number.isFinite(tier.minQuantity) &&
          tier.minQuantity > 0 &&
          Number.isFinite(tier.percentage) &&
          tier.percentage > 0,
      )
      .sort((a, b) => a.minQuantity - b.minQuantity);
  } catch {
    return [];
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  let shop = url.searchParams.get("shop");
  let admin: AppProxyAdmin | null = null;

  try {
    const context = (await authenticate.public.appProxy(request)) as {
      session?: { shop?: string } | null;
      admin?: AppProxyAdmin | null;
    } | null;
    shop = context?.session?.shop ?? shop;
    admin = context?.admin ?? null;
  } catch {
    return jsonResponse({ bundles: [], error: "Unauthorized" }, 401);
  }

  if (!shop) {
    return jsonResponse({ bundles: [], error: "Missing shop" }, 400);
  }

  const productId = url.searchParams.get("product_id");
  const now = new Date();

  // Record that the widget is installed, even when there is nothing to show yet.
  try {
    await prisma.shopStatus.upsert({
      where: { shop },
      create: { shop, widgetSeenAt: now },
      update: { widgetSeenAt: now },
    });
  } catch {
    // Setup tracking must never block the storefront.
  }

  const bundles = await prisma.bundle.findMany({
    where: {
      shop,
      status: "active",
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    include: { items: { orderBy: { position: "asc" } } },
    orderBy: { createdAt: "asc" },
  });

  // Products can change price, title, or image at any time. Always resolve the
  // latest data from Shopify so the storefront never shows a stale snapshot.
  let liveSnapshots = new Map<string, ProductSnapshot>();
  if (admin) {
    const productIds = [
      ...new Set(bundles.flatMap((bundle) => bundle.items.map((i) => i.productId))),
    ];
    if (productIds.length > 0) {
      try {
        liveSnapshots = await fetchProductSnapshots(admin, productIds);
      } catch {
        liveSnapshots = new Map();
      }
    }
  }

  const payload = bundles
    .map((bundle) => {
      const items = bundle.items.map((item) => {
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
          productId: numericId(item.productId),
          variantId: numericId(item.variantId),
          productTitle: live.productTitle,
          variantTitle: live.variantTitle,
          imageUrl: live.imageUrl,
          price: live.price,
          quantity: item.quantity,
          minQuantity: item.minQuantity,
          // the bundle's "max of each product" applies to every item
          maxQuantity: itemCap(bundle.maxPerItem, item.maxQuantity) || null,
        };
      });

      const parentItem = bundle.items.find((item) => Boolean(item.variantId));

      return {
        id: bundle.id,
        title: bundle.title,
        // a template note left from older versions is not for shoppers
        description: isTemplateDescription(bundle.description)
          ? null
          : bundle.description,
        type: bundle.type,
        discountType: bundle.discountType,
        discountValue: bundle.discountValue,
        discountTiers: parseTiers(bundle.discountTiers),
        widgetStyle: bundle.widgetStyle,
        accentColor: bundle.accentColor,
        layout: bundle.layout,
        minQuantity: bundle.minQuantity,
        maxQuantity: bundle.maxQuantity,
        maxPerItem: bundle.maxPerItem,
        parentVariantId: parentItem?.variantId ?? null,
        items,
      };
    })
    .filter((bundle) => bundle.items.length > 0)
    .filter((bundle) =>
      productId
        ? bundle.items.some((item) => item.productId === productId)
        : true,
    );

  if (payload.length > 0) {
    const events = payload.map((bundle) => ({
      shop,
      bundleId: bundle.id,
      type: "view",
    }));
    try {
      await prisma.bundleEvent.createMany({ data: events });
    } catch {
      // Fall back to individual inserts if createMany is unavailable.
      await Promise.all(
        events.map((data) =>
          prisma.bundleEvent.create({ data }).catch(() => null),
        ),
      );
    }
  }

  return jsonResponse({ bundles: payload });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const url = new URL(request.url);
  let shop = url.searchParams.get("shop");

  try {
    const context = (await authenticate.public.appProxy(request)) as {
      session?: { shop?: string } | null;
    } | null;
    shop = context?.session?.shop ?? shop;
  } catch {
    // App proxy POSTs still carry the shop query param; tracking is non-critical.
  }

  if (!shop) {
    return jsonResponse({ ok: false, error: "Missing shop" }, 400);
  }

  let body: {
    type?: unknown;
    bundleId?: unknown;
    value?: unknown;
    items?: unknown;
  } = {};
  try {
    const text = await request.text();
    if (text) body = JSON.parse(text) as typeof body;
  } catch {
    return jsonResponse({ ok: false, error: "Invalid body" }, 400);
  }

  const bundleId = typeof body.bundleId === "string" ? body.bundleId : "";
  if (!bundleId) {
    return jsonResponse({ ok: false, error: "Missing bundleId" }, 400);
  }

  const bundle = await prisma.bundle.findFirst({
    where: { id: bundleId, shop },
    select: { id: true },
  });
  if (!bundle) {
    return jsonResponse({ ok: false, error: "Bundle not found" }, 404);
  }

  // Older widget builds send no type; those are add-to-carts
  const type = body.type === "view" ? "view" : "add_to_cart";

  const rawValue = Number(body.value);
  const value =
    type === "add_to_cart" && Number.isFinite(rawValue) ? rawValue : null;

  const rawItems = Math.trunc(Number(body.items));
  const items =
    type === "add_to_cart" && rawItems > 0 && rawItems <= 1000
      ? rawItems
      : null;

  try {
    await prisma.bundleEvent.create({
      data: { shop, bundleId: bundle.id, type, value, items },
    });
  } catch {
    return jsonResponse({ ok: false }, 200);
  }

  return jsonResponse({ ok: true });
};
