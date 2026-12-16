import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  fetchProductSnapshots,
  parseProductSnapshot,
  syncBundleItems,
} from "../services/product-sync.server";

type ProductEventPayload = {
  data?: { product?: unknown } | null;
  query_variables?: { productId?: string } | null;
};

function resolveProductId(payload: ProductEventPayload): string | null {
  const inline = parseProductSnapshot(payload.data?.product);
  if (inline) return inline.id;

  const fromVariables = payload.query_variables?.productId;
  return typeof fromVariables === "string" && fromVariables
    ? fromVariables
    : null;
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, admin } = await authenticate.webhook(request);
  const event = payload as ProductEventPayload;

  try {
    const inline = parseProductSnapshot(event.data?.product);
    if (inline) {
      await syncBundleItems(shop, inline);
      return new Response(null, { status: 200 });
    }

    const productId = resolveProductId(event);
    if (productId && admin) {
      const snapshots = await fetchProductSnapshots(admin, [productId]);
      const snapshot = snapshots.get(productId);
      if (snapshot) {
        await syncBundleItems(shop, snapshot);
      }
    }
  } catch (error) {
    console.error(
      `Failed to sync bundle items after ${topic} for ${shop}`,
      error,
    );
    return new Response(null, { status: 500 });
  }

  return new Response(null, { status: 200 });
};
