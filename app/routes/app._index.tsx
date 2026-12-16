import { useEffect } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LinksFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  Link,
  useFetcher,
  useLoaderData,
  useNavigate,
  useRevalidator,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { syncAllActiveBundles } from "../services/bundle-sync.server";
import adminStyles from "../styles/admin.css?url";

const DAY = 24 * 60 * 60 * 1000;
const PERIODS = [7, 30, 90];
const DISCOUNT_TYPES = ["percentage", "fixed", "tiered", "dynamic"];

type Event = {
  type: string;
  value: number | null;
  items: number | null;
  createdAt: Date;
};

function summarize(events: Event[]) {
  const adds = events.filter((e) => e.type === "add_to_cart");
  const views = events.length - adds.length;
  const counted = adds.filter((e) => e.items);
  return {
    value: adds.reduce((sum, e) => sum + (e.value ?? 0), 0),
    added: adds.length,
    itemsPerBox: counted.length
      ? counted.reduce((sum, e) => sum + (e.items ?? 0), 0) / counted.length
      : 0,
    // views were not tracked before, so older periods can have more adds
    conversion: views ? Math.min(100, (adds.length / views) * 100) : 0,
  };
}

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: adminStyles },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const requested = Number(new URL(request.url).searchParams.get("days"));
  const days = PERIODS.includes(requested) ? requested : 30;
  const now = Date.now();
  const since = now - days * DAY;

  let currency = "USD";
  try {
    const response = await admin.graphql(
      `#graphql
        query BundleShopCurrency {
          shop { currencyCode }
        }`,
    );
    const json = (await response.json()) as {
      data?: { shop?: { currencyCode?: string } };
    };
    currency = json.data?.shop?.currencyCode ?? "USD";
  } catch {
    currency = "USD";
  }

  const [events, total, unsynced, status, anyView, anyAdd, live, recent] =
    await Promise.all([
      prisma.bundleEvent.findMany({
        where: { shop, createdAt: { gte: new Date(now - 2 * days * DAY) } },
        select: { type: true, value: true, items: true, createdAt: true },
      }),
      prisma.bundle.count({ where: { shop } }),
      prisma.bundle.count({
        where: {
          shop,
          status: "active",
          discountType: { in: DISCOUNT_TYPES },
          automaticDiscountId: null,
        },
      }),
      prisma.shopStatus.findUnique({ where: { shop } }),
      prisma.bundleEvent.findFirst({
        where: { shop, type: "view" },
        select: { id: true },
      }),
      prisma.bundleEvent.findFirst({
        where: { shop, type: "add_to_cart" },
        select: { id: true },
      }),
      // a bundle shoppers can see right now, if there is one
      prisma.bundle.findFirst({
        where: {
          shop,
          status: "active",
          items: { some: {} },
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: new Date(now) } }] },
            { OR: [{ endsAt: null }, { endsAt: { gte: new Date(now) } }] },
          ],
        },
        orderBy: { createdAt: "asc" },
        select: { items: { orderBy: { position: "asc" }, take: 1 } },
      }),
      prisma.bundleEvent.findMany({
        where: { shop, type: "add_to_cart" },
        orderBy: { createdAt: "desc" },
        take: 5,
        include: { bundle: { select: { id: true, title: true } } },
      }),
    ]);

  // A product page where the widget has something to show
  let productUrl: string | null = null;
  let productPath: string | null = null;
  const productId = live?.items[0]?.productId;
  if (productId) {
    try {
      const response = await admin.graphql(
        `#graphql
          query BundleSetupProduct($id: ID!) {
            product(id: $id) {
              handle
              onlineStoreUrl
              onlineStorePreviewUrl
            }
          }`,
        { variables: { id: productId } },
      );
      const json = (await response.json()) as {
        data?: {
          product?: {
            handle: string;
            onlineStoreUrl: string | null;
            onlineStorePreviewUrl: string | null;
          } | null;
        };
      };
      const product = json.data?.product;
      if (product) {
        productUrl = product.onlineStoreUrl ?? product.onlineStorePreviewUrl;
        productPath = `/products/${product.handle}`;
      }
    } catch {
      productUrl = null;
    }
  }

  const current = events.filter((e) => e.createdAt.getTime() >= since);
  const previous = events.filter((e) => e.createdAt.getTime() < since);

  // 15 equal slices of the selected period
  const slice = (days * DAY) / 15;
  const bars = Array.from({ length: 15 }, (_, i) => ({
    start: since + i * slice,
    value: 0,
  }));
  for (const event of current) {
    if (event.type !== "add_to_cart") continue;
    const index = Math.min(
      14,
      Math.floor((event.createdAt.getTime() - since) / slice),
    );
    bars[index].value += event.value ?? 0;
  }

  const counted = current.filter((e) => e.type === "add_to_cart" && e.items);
  const share = (test: (items: number) => boolean) =>
    counted.length
      ? Math.round(
          (counted.filter((e) => test(e.items ?? 0)).length / counted.length) *
            100,
        )
      : 0;

  return {
    days,
    currency,
    total,
    unsynced,
    widgetActive: Boolean(
      status && status.widgetSeenAt.getTime() >= now - 7 * DAY,
    ),
    widgetInstalled: Boolean(status || anyView || anyAdd),
    hasLiveBundle: Boolean(live),
    hasAdds: Boolean(anyAdd),
    productUrl,
    stats: summarize(current),
    previous: summarize(previous),
    bars,
    sizes: [
      { label: "Up to 3 items", pct: share((n) => n <= 3) },
      { label: "4 items", pct: share((n) => n === 4) },
      { label: "5 items or more", pct: share((n) => n >= 5) },
    ],
    hasSizes: counted.length > 0,
    recent: recent.map((event) => ({
      id: event.id,
      bundleId: event.bundle.id,
      title: event.bundle.title,
      items: event.items,
      value: event.value,
      createdAt: event.createdAt.toISOString(),
    })),
    // "bundle-builder" is the block file name in extensions/bundle-widget
    themeEditorUrl:
      "shopify:admin/themes/current/editor?template=product" +
      (productPath ? `&previewPath=${encodeURIComponent(productPath)}` : "") +
      // eslint-disable-next-line no-undef
      `&addAppBlockId=${process.env.SHOPIFY_API_KEY}/bundle-builder&target=newAppsSection`,
  };
};

export type DashboardAction = {
  ok: boolean;
  message?: string;
  error?: string;
};

export const action = async ({
  request,
}: ActionFunctionArgs): Promise<DashboardAction> => {
  const { session, admin } = await authenticate.admin(request);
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
    error: result.errors.length
      ? result.errors.slice(0, 3).join(" | ")
      : undefined,
  };
};

function Delta({ now, before }: { now: number; before: number }) {
  if (before <= 0) return null;
  const change = Math.round(((now - before) / before) * 100);
  return (
    <span
      className={`bx-badge ${change < 0 ? "bx-badge--critical" : "bx-badge--success"}`}
    >
      {change < 0 ? "↓" : "↑"} {Math.abs(change)}%
    </span>
  );
}

export default function Dashboard() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<DashboardAction>();
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const { revalidate } = useRevalidator();
  const syncing = fetcher.state !== "idle";

  useEffect(() => {
    const result = fetcher.data;
    if (!result) return;
    shopify.toast.show(
      result.ok
        ? (result.message ?? "Done")
        : (result.error ?? result.message ?? "Something went wrong"),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.data]);

  // The other setup steps happen in another tab, so re-check on return
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") revalidate();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [revalidate]);

  const money = (value: number) => {
    try {
      return new Intl.NumberFormat("en", {
        style: "currency",
        currency: data.currency,
      }).format(value);
    } catch {
      return value.toFixed(2);
    }
  };
  const day = (time: number | string) =>
    new Date(time).toLocaleDateString("en", {
      month: "short",
      day: "numeric",
    });

  const stats = [
    { key: "value", label: "Add-to-cart value", text: money(data.stats.value) },
    {
      key: "added",
      label: "Bundles added to cart",
      text: String(data.stats.added),
    },
    {
      key: "itemsPerBox",
      label: "Items per box",
      text: data.stats.itemsPerBox.toFixed(1),
    },
    {
      key: "conversion",
      label: "Widget conversion",
      text: `${data.stats.conversion.toFixed(1)}%`,
    },
  ] as const;

  const checks: {
    label: string;
    done: boolean;
    help?: string;
    action?: { label: string; href: string; target?: "_top" | "_blank" };
  }[] = [
    { label: "Install the app", done: true },
    {
      label: "Create your first bundle",
      done: data.total > 0,
      help: "Pick the products and the discount.",
      action: { label: "Create bundle", href: "/app/bundles/new" },
    },
    {
      label: "Activate a bundle",
      done: data.hasLiveBundle,
      help: "Draft, scheduled and expired bundles are hidden from shoppers.",
      action: { label: "View bundles", href: "/app/bundles" },
    },
    {
      label: "Turn on the storefront widget",
      done: data.widgetInstalled,
      help: "Add the Bundle Builder block, save the theme, then open a product page.",
      action: {
        label: "Open theme editor",
        href: data.themeEditorUrl,
        target: "_top",
      },
    },
    {
      label: "Get your first add to cart",
      done: data.hasAdds,
      help: "Add a bundle to the cart on your store to test it.",
      action: data.productUrl
        ? { label: "View product", href: data.productUrl, target: "_blank" }
        : undefined,
    },
  ];
  const doneCount = checks.filter((c) => c.done).length;
  const nextStep = checks.find((c) => !c.done);
  const peak = Math.max(...data.bars.map((b) => b.value));

  return (
    <s-page heading="Dashboard" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => navigate("/app/bundles/new")}
      >
        Create bundle
      </s-button>

      <div className="bx-stack">
        <div className="bx-segment" role="group" aria-label="Date range">
          {PERIODS.map((days) => (
            <Link
              key={days}
              to={`?days=${days}`}
              aria-current={data.days === days}
            >
              {days} days
            </Link>
          ))}
        </div>

        <div className="bx-card bx-pad bx-between">
          <div>
            <div className="bx-row">
              <h2 className="bx-title">Storefront widget</h2>
              <span
                className={`bx-badge ${data.widgetActive ? "bx-badge--success" : "bx-badge--warning"}`}
              >
                {data.widgetActive ? "Active" : "Not detected"}
              </span>
            </div>
            <div className="bx-muted">
              {data.widgetActive
                ? "The widget has loaded on your storefront in the last 7 days."
                : "Add the Bundle Builder block to your product page so shoppers can see your bundles."}
            </div>
          </div>
          <a className="bx-btn" href={data.themeEditorUrl} target="_top">
            Open theme editor
          </a>
        </div>

        {data.unsynced > 0 ? (
          <div className="bx-card bx-pad bx-between">
            <span>
              {data.unsynced} active bundle
              {data.unsynced === 1 ? " has a discount" : "s have discounts"} not
              synced to Shopify yet.
            </span>
            <button
              type="button"
              className="bx-btn"
              disabled={syncing}
              onClick={() =>
                fetcher.submit({ intent: "syncAll" }, { method: "post" })
              }
            >
              Sync all discounts
            </button>
          </div>
        ) : null}

        <div className="bx-card bx-clip">
          <div className="bx-stats">
            {stats.map((stat) => (
              <div className="bx-stat" key={stat.key}>
                <div>{stat.label}</div>
                <div className="bx-row" style={{ marginTop: 10 }}>
                  <span className="bx-stat-value">{stat.text}</span>
                  <Delta
                    now={data.stats[stat.key]}
                    before={data.previous[stat.key]}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bx-columns bx-columns--stretch">
          <div className="bx-card bx-pad bx-main">
            <div className="bx-between">
              <h2 className="bx-title">Add-to-cart value</h2>
              <span className="bx-muted bx-small">Peak {money(peak)}</span>
            </div>
            <div
              className="bx-chart"
              role="img"
              aria-label={`Add-to-cart value over the last ${data.days} days`}
            >
              {data.bars.map((bar) => (
                <div
                  key={bar.start}
                  title={`${day(bar.start)}: ${money(bar.value)}`}
                  style={{ height: `${peak ? (bar.value / peak) * 100 : 0}%` }}
                />
              ))}
            </div>
            <div
              className="bx-between bx-muted bx-small"
              style={{ marginTop: 8 }}
            >
              <span>{day(data.bars[0].start)}</span>
              <span>{day(data.bars[7].start)}</span>
              <span>Today</span>
            </div>
          </div>

          <div className="bx-card bx-pad bx-side">
            <h2 className="bx-title">Box size</h2>
            <div className="bx-muted">Share of bundles by items picked</div>
            {data.hasSizes ? (
              <div className="bx-stack" style={{ marginTop: 18 }}>
                {data.sizes.map((size) => (
                  <div key={size.label}>
                    <div className="bx-between">
                      <span>{size.label}</span>
                      <strong>{size.pct}%</strong>
                    </div>
                    <div className="bx-track" style={{ marginTop: 6 }}>
                      <div style={{ width: `${size.pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bx-empty">No add-to-carts in this period yet.</div>
            )}
          </div>
        </div>

        <div className="bx-columns">
          <div className="bx-card bx-pad bx-side">
            <div className="bx-between">
              <h2 className="bx-title">Setup guide</h2>
              <span className="bx-muted bx-small">{doneCount} of {checks.length} done</span>
            </div>
            <div
              className="bx-track bx-track--dark"
              style={{ height: 6, marginTop: 10 }}
            >
              <div style={{ width: `${(doneCount / checks.length) * 100}%` }} />
            </div>
            {checks.map((check) => (
              <div className="bx-check" key={check.label}>
                <span
                  className="bx-check-dot"
                  data-done={check.done}
                  role="img"
                  aria-label={check.done ? "Done" : "Not done"}
                >
                  {check.done ? (
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#fff"
                      strokeWidth="3.2"
                      aria-hidden="true"
                    >
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  ) : null}
                </span>
                <div className="bx-check-body">
                  <span>{check.label}</span>
                  {check === nextStep ? (
                    <>
                      <span className="bx-muted bx-small">{check.help}</span>
                      {check.action?.target ? (
                        <a
                          className="bx-btn"
                          href={check.action.href}
                          target={check.action.target}
                          rel="noreferrer"
                        >
                          {check.action.label}
                        </a>
                      ) : check.action ? (
                        <Link className="bx-btn" to={check.action.href}>
                          {check.action.label}
                        </Link>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <div className="bx-card bx-clip bx-main">
            <h2 className="bx-title bx-pad">Recent bundle add-to-carts</h2>
            {data.recent.length === 0 ? (
              <div className="bx-empty">Nothing added to cart yet.</div>
            ) : (
              <div className="bx-table-wrap">
                <table className="bx-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Bundle</th>
                      <th>Items</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent.map((row) => (
                      <tr key={row.id}>
                        <td>{day(row.createdAt)}</td>
                        <td>
                          <Link to={`/app/bundles/${row.bundleId}`}>
                            {row.title}
                          </Link>
                        </td>
                        <td>{row.items ?? "-"}</td>
                        <td>{money(row.value ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
