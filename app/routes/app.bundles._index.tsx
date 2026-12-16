import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LinksFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Link, useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import {
  deleteAutomaticDiscount,
  ensureCartTransform,
  syncAllActiveBundles,
  syncBundleDiscount,
} from "../services/bundle-sync.server";
import { ConfirmDialog, type Confirmation } from "../components/ConfirmDialog";
import adminStyles from "../styles/admin.css?url";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: adminStyles },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const [bundles, adds] = await Promise.all([
    prisma.bundle.findMany({
      where: { shop: session.shop },
      orderBy: { updatedAt: "desc" },
      include: { _count: { select: { items: true } } },
    }),
    prisma.bundleEvent.groupBy({
      by: ["bundleId"],
      where: { shop: session.shop, type: "add_to_cart" },
      _count: { _all: true },
      _sum: { value: true },
    }),
  ]);

  const stats = Object.fromEntries(
    adds.map((row) => [
      row.bundleId,
      { added: row._count._all, value: row._sum.value ?? 0 },
    ]),
  );

  return { bundles, stats };
};

export type BundleListAction = {
  ok: boolean;
  message?: string;
  error?: string;
  synced?: number;
  failed?: number;
};

export const action = async ({
  request,
}: ActionFunctionArgs): Promise<BundleListAction> => {
  const { session, admin } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");
  const ids = String(formData.get("ids") ?? "")
    .split(",")
    .filter(Boolean);

  if (intent === "syncAll") {
    const result = await syncAllActiveBundles(admin, session.shop);
    const parts = [
      `Synced ${result.synced} bundle discount${result.synced === 1 ? "" : "s"}.`,
    ];
    if (result.failed > 0) parts.push(`${result.failed} failed.`);
    if (result.transformError) {
      parts.push(`Cart transform: ${result.transformError}`);
    }
    return {
      ok: result.failed === 0,
      message: parts.join(" "),
      synced: result.synced,
      failed: result.failed,
      error: result.errors.length ? result.errors.slice(0, 3).join(" | ") : undefined,
    };
  }

  const bundles = await prisma.bundle.findMany({
    where: { id: { in: ids }, shop: session.shop },
    include: { items: true },
  });
  if (bundles.length === 0) {
    return { ok: false, error: "Bundle not found." };
  }

  const status = String(formData.get("status") ?? "");
  if (
    intent === "setStatus" &&
    !["draft", "active", "archived"].includes(status)
  ) {
    return { ok: false, error: "Invalid status." };
  }
  if (!["duplicate", "setStatus", "delete"].includes(intent)) {
    return { ok: false, error: "Unknown action." };
  }

  const warnings: string[] = [];
  for (const bundle of bundles) {
  if (intent === "duplicate") {
    await prisma.bundle.create({
      data: {
        shop: session.shop,
        title: `${bundle.title} (copy)`,
        description: bundle.description,
        type: bundle.type,
        status: "draft",
        minQuantity: bundle.minQuantity,
        maxQuantity: bundle.maxQuantity,
        maxPerItem: bundle.maxPerItem,
        discountType: bundle.discountType,
        discountValue: bundle.discountValue,
        discountTiers: bundle.discountTiers,
        widgetStyle: bundle.widgetStyle,
        accentColor: bundle.accentColor,
        layout: bundle.layout,
        startsAt: bundle.startsAt,
        endsAt: bundle.endsAt,
        items: {
          create: bundle.items.map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            productTitle: item.productTitle,
            variantTitle: item.variantTitle,
            imageUrl: item.imageUrl,
            price: item.price,
            quantity: item.quantity,
            minQuantity: item.minQuantity,
            maxQuantity: item.maxQuantity,
            position: item.position,
          })),
        },
      },
    });
    } else if (intent === "setStatus") {
      await prisma.bundle.update({ where: { id: bundle.id }, data: { status } });

      const discounted = ["percentage", "fixed", "tiered", "dynamic"].includes(
        bundle.discountType,
      );
      // create the discount when going live, remove it when leaving Active
      if (status === "active" ? discounted : bundle.automaticDiscountId) {
        const transform =
          status === "active" ? await ensureCartTransform(admin) : null;
        const result = await syncBundleDiscount(admin, { ...bundle, status });
        if (result.ok) {
          await prisma.bundle.update({
            where: { id: bundle.id },
            data: { automaticDiscountId: result.discountId },
          });
        } else {
          warnings.push(`${bundle.title}: discount sync failed: ${result.error}`);
        }
        if (transform && !transform.ok) {
          warnings.push(`cart transform: ${transform.error}`);
        }
      }
    } else {
      if (bundle.automaticDiscountId) {
        await deleteAutomaticDiscount(admin, bundle.automaticDiscountId);
      }
      await prisma.bundle.delete({ where: { id: bundle.id } });
    }
  }

  const count = `${bundles.length} bundle${bundles.length === 1 ? "" : "s"}`;
  const done =
    intent === "duplicate"
      ? "duplicated as draft"
      : intent === "delete"
        ? "deleted"
        : status === "active"
          ? "set as active"
          : status === "archived"
            ? "archived"
            : "set as draft";

  return {
    ok: true,
    message: warnings.length
      ? `${count} ${done}, but ${warnings.slice(0, 3).join("; ")}.`
      : `${count} ${done}`,
  };
};

const statusLabels: Record<string, string> = {
  draft: "Draft",
  active: "Active",
  archived: "Archived",
};

type Row = {
  status: string;
  discountType: string;
  discountValue: number | null;
  discountTiers: string | null;
  automaticDiscountId: string | null;
  startsAt: Date | string | null;
  endsAt: Date | string | null;
};

function discountText(bundle: Row): string {
  const value = bundle.discountValue ?? 0;
  if (bundle.discountType === "percentage") return `${value}% off`;
  if (bundle.discountType === "fixed") return `${value} off`;
  if (bundle.discountType === "dynamic") return `Fixed price ${value}`;
  if (bundle.discountType !== "tiered") return "No discount";
  try {
    const tiers = JSON.parse(bundle.discountTiers ?? "[]") as {
      minQuantity: number;
      percentage: number;
    }[];
    return tiers
      .map((t) => `${t.minQuantity} items ${t.percentage}%`)
      .join(", ");
  } catch {
    return "Tiered";
  }
}

function scheduleLabel(bundle: Row) {
  const now = Date.now();
  if (bundle.startsAt && new Date(bundle.startsAt).getTime() > now) {
    return "Scheduled";
  }
  if (bundle.endsAt && new Date(bundle.endsAt).getTime() < now) {
    return "Expired";
  }
  return null;
}

const FILTERS = ["all", "active", "draft", "archived"];

export default function BundleList() {
  const { bundles, stats } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<BundleListAction>();
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  const busy = fetcher.state !== "idle";

  useEffect(() => {
    const data = fetcher.data;
    if (!data) return;
    if (data.ok) {
      shopify.toast.show(data.message ?? "Done");
    } else {
      shopify.toast.show(data.error ?? "Something went wrong");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.data]);

  const visible = bundles.filter(
    (b) =>
      (filter === "all" || b.status === filter) &&
      b.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const chosen = visible.filter((b) => selected.includes(b.id)).map((b) => b.id);
  const allChosen = visible.length > 0 && chosen.length === visible.length;

  const run = (intent: string, extra: Record<string, string> = {}) => {
    fetcher.submit(
      { intent, ids: chosen.join(","), ...extra },
      { method: "post" },
    );
    setSelected([]);
  };

  return (
    <s-page heading="Bundles" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => navigate("/app/bundles/new")}
      >
        Create bundle
      </s-button>
      <s-button
        slot="secondary-actions"
        onClick={() => run("syncAll")}
        disabled={busy}
      >
        Sync all discounts
      </s-button>

      <div className="bx-stack">
        {fetcher.data?.error ? (
          <div role="alert" className="bx-banner">
            {fetcher.data.error}
          </div>
        ) : null}

        <div className="bx-card bx-clip">
          <div className="bx-row" style={{ padding: "8px 12px" }}>
            <div className="bx-row" role="group" aria-label="Status filter">
              {FILTERS.map((key) => (
                <button
                  type="button"
                  key={key}
                  className="bx-filter"
                  aria-pressed={filter === key}
                  onClick={() => {
                    setFilter(key);
                    setSelected([]);
                  }}
                >
                  {statusLabels[key] ?? "All"}{" "}
                  {key === "all"
                    ? bundles.length
                    : bundles.filter((b) => b.status === key).length}
                </button>
              ))}
            </div>
            <input
              type="search"
              className="bx-input bx-grow"
              style={{ minWidth: 200, width: "auto" }}
              aria-label="Search bundles"
              placeholder="Search bundles"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelected([]);
              }}
            />
          </div>

          {chosen.length > 0 ? (
            <div className="bx-row" style={{ padding: "8px 12px" }}>
              <strong>{chosen.length} selected</strong>
              <button
                type="button"
                className="bx-btn"
                disabled={busy}
                onClick={() => run("setStatus", { status: "active" })}
              >
                Set as active
              </button>
              <button
                type="button"
                className="bx-btn"
                disabled={busy}
                onClick={() => run("setStatus", { status: "draft" })}
              >
                Set as draft
              </button>
              <button
                type="button"
                className="bx-btn"
                disabled={busy}
                onClick={() => run("setStatus", { status: "archived" })}
              >
                Archive
              </button>
              <button
                type="button"
                className="bx-btn"
                disabled={busy}
                onClick={() => run("duplicate")}
              >
                Duplicate
              </button>
              <button
                type="button"
                className="bx-btn"
                style={{ color: "#8e1f0b" }}
                disabled={busy}
                onClick={() =>
                  setConfirmation({
                    title: `Delete ${chosen.length} bundle${chosen.length === 1 ? "" : "s"}?`,
                    body: "This also removes the Shopify discounts and cannot be undone.",
                    confirmLabel: "Delete",
                    onConfirm: () => run("delete"),
                  })
                }
              >
                Delete
              </button>
            </div>
          ) : null}

          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all bundles"
                      checked={allChosen}
                      ref={(el) => {
                        if (el) {
                          el.indeterminate = chosen.length > 0 && !allChosen;
                        }
                      }}
                      onChange={() =>
                        setSelected(
                          chosen.length ? [] : visible.map((b) => b.id),
                        )
                      }
                    />
                  </th>
                  <th>Bundle</th>
                  <th>Status</th>
                  <th>Type</th>
                  <th>Discount</th>
                  <th>Added to cart</th>
                  <th>Cart value</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((bundle) => {
                  const on = chosen.includes(bundle.id);
                  const schedule = scheduleLabel(bundle);
                  const stat = stats[bundle.id];
                  return (
                    <tr key={bundle.id} aria-selected={on}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${bundle.title}`}
                          checked={on}
                          onChange={() =>
                            setSelected(
                              on
                                ? selected.filter((id) => id !== bundle.id)
                                : [...selected, bundle.id],
                            )
                          }
                        />
                      </td>
                      <td>
                        <Link to={`/app/bundles/${bundle.id}`}>
                          {bundle.title}
                        </Link>
                        <div className="bx-muted bx-small">
                          {bundle._count.items} product
                          {bundle._count.items === 1 ? "" : "s"}
                          {schedule ? ` · ${schedule}` : ""}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`bx-badge${bundle.status === "active" ? " bx-badge--success" : ""}`}
                        >
                          {statusLabels[bundle.status] ?? bundle.status}
                        </span>
                      </td>
                      <td>
                        {bundle.type === "mix_and_match"
                          ? "Mix & match"
                          : "Fixed set"}
                      </td>
                      <td>
                        <span className="bx-muted">{discountText(bundle)}</span>{" "}
                        {bundle.status === "active" &&
                        bundle.discountType !== "none" &&
                        !bundle.automaticDiscountId ? (
                          <span className="bx-badge bx-badge--warning">
                            Not synced
                          </span>
                        ) : null}
                      </td>
                      <td>{stat?.added ?? 0}</td>
                      <td>{(stat?.value ?? 0).toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {visible.length === 0 ? (
            <div className="bx-empty">
              {bundles.length === 0
                ? "You don't have any bundles yet."
                : "No bundles found. Try changing the search or filter."}
            </div>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        confirmation={confirmation}
        onClose={() => setConfirmation(null)}
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
