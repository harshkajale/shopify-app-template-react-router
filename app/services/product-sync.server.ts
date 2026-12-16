import prisma from "../db.server";

type AdminGraphql = {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
};

export type ProductVariantSnapshot = {
  id: string;
  title: string | null;
  price: string | null;
  imageUrl: string | null;
};

export type ProductSnapshot = {
  id: string;
  title: string | null;
  imageUrl: string | null;
  variants: ProductVariantSnapshot[];
};

type GraphqlProductNode = {
  id?: string | null;
  title?: string | null;
  featuredImage?: { url?: string | null } | null;
  variants?: {
    nodes?: {
      id?: string | null;
      title?: string | null;
      price?: string | null;
      image?: { url?: string | null } | null;
    }[];
  } | null;
};

const PRODUCT_SNAPSHOTS_QUERY = `#graphql
  query BundleProductSnapshots($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        title
        featuredImage {
          url
        }
        variants(first: 250) {
          nodes {
            id
            title
            price
            image {
              url
            }
          }
        }
      }
    }
  }
`;

export function parseProductSnapshot(node: unknown): ProductSnapshot | null {
  if (!node || typeof node !== "object") return null;
  const product = node as GraphqlProductNode;
  if (!product.id) return null;

  const productImage = product.featuredImage?.url ?? null;
  const variants = (product.variants?.nodes ?? [])
    .filter((variant) => Boolean(variant?.id))
    .map((variant) => ({
      id: variant.id as string,
      title: variant.title ?? null,
      price: variant.price ?? null,
      imageUrl: variant.image?.url ?? productImage,
    }));

  return {
    id: product.id,
    title: product.title ?? null,
    imageUrl: productImage,
    variants,
  };
}

export async function fetchProductSnapshots(
  admin: AdminGraphql,
  productIds: string[],
): Promise<Map<string, ProductSnapshot>> {
  const uniqueIds = [...new Set(productIds.filter(Boolean))];
  const snapshots = new Map<string, ProductSnapshot>();

  for (let index = 0; index < uniqueIds.length; index += 250) {
    const chunk = uniqueIds.slice(index, index + 250);
    const response = await admin.graphql(PRODUCT_SNAPSHOTS_QUERY, {
      variables: { ids: chunk },
    });
    const json = (await response.json()) as {
      data?: { nodes?: unknown[] | null };
    };
    for (const node of json.data?.nodes ?? []) {
      const snapshot = parseProductSnapshot(node);
      if (snapshot) snapshots.set(snapshot.id, snapshot);
    }
  }

  return snapshots;
}

export type LiveItemFields = {
  productTitle: string | null;
  variantTitle: string | null;
  price: string | null;
  imageUrl: string | null;
};

export function pickLiveItemFields(
  snapshot: ProductSnapshot | undefined,
  variantId: string | null,
  fallback: LiveItemFields,
): LiveItemFields {
  const variant =
    snapshot && variantId
      ? snapshot.variants.find((entry) => entry.id === variantId)
      : undefined;

  return {
    productTitle: snapshot?.title ?? fallback.productTitle,
    variantTitle: variant?.title ?? fallback.variantTitle,
    price: variant?.price ?? fallback.price,
    imageUrl: variant?.imageUrl ?? snapshot?.imageUrl ?? fallback.imageUrl,
  };
}

export async function syncBundleItems(
  shop: string,
  snapshot: ProductSnapshot,
): Promise<number> {
  const items = await prisma.bundleItem.findMany({
    where: { productId: snapshot.id, bundle: { shop } },
    select: { id: true, variantId: true },
  });

  if (items.length === 0) return 0;

  const variants = new Map(
    snapshot.variants.map((variant) => [variant.id, variant]),
  );

  const updates = items.map((item) => {
    const variant = item.variantId ? variants.get(item.variantId) : undefined;
    const data: {
      productTitle?: string;
      variantTitle?: string | null;
      price?: string;
      imageUrl?: string;
    } = {};

    if (snapshot.title) data.productTitle = snapshot.title;
    if (variant) {
      if (variant.title != null) data.variantTitle = variant.title;
      if (variant.price != null) data.price = variant.price;
      if (variant.imageUrl) data.imageUrl = variant.imageUrl;
    } else if (snapshot.imageUrl) {
      data.imageUrl = snapshot.imageUrl;
    }

    return prisma.bundleItem.update({ where: { id: item.id }, data });
  });

  await prisma.$transaction(updates);
  return items.length;
}
