import { useEffect, useState } from "react";
import { useFetcher, useNavigate } from "react-router";
import { SaveBar, useAppBridge } from "@shopify/app-bridge-react";

import {
  ACCENTS,
  DEFAULT_ACCENT,
  LAYOUTS,
  WIDGET_STYLES,
  normalizeAccent,
  resolveAccent,
  type AccentKey,
  type WidgetLayout,
  type WidgetStyle,
} from "../lib/widget-options";
import {
  applyBundleTemplate,
  BUNDLE_TEMPLATES,
  isTemplateDescription,
} from "../lib/bundle-templates";
import { ConfirmDialog, type Confirmation } from "./ConfirmDialog";
import { WidgetPreview } from "./WidgetPreview";
import { pickableTotal } from "../lib/bundle-pricing";

export type BundleItemState = {
  productId: string;
  variantId: string | null;
  productTitle: string;
  variantTitle: string | null;
  imageUrl: string | null;
  price: string | null;
  quantity: number;
  minQuantity: number;
  maxQuantity: number | null;
};

export type BundleDiscountType =
  | "none"
  | "percentage"
  | "fixed"
  | "tiered"
  | "dynamic";

export type BundleDiscountTier = {
  minQuantity: number;
  percentage: number;
};

export type BundleState = {
  title: string;
  description: string;
  type: "fixed" | "mix_and_match";
  status: "draft" | "active" | "archived";
  minQuantity: number;
  maxQuantity: number | null;
  // most of any one product per box, null = no limit (1 = unique products)
  maxPerItem: number | null;
  discountType: BundleDiscountType;
  discountValue: number | null;
  discountTiers: BundleDiscountTier[];
  widgetStyle: WidgetStyle;
  accentColor: AccentKey;
  layout: WidgetLayout;
  // ISO timestamps, null = unbounded
  startsAt: string | null;
  endsAt: string | null;
  items: BundleItemState[];
};

export const emptyBundle: BundleState = {
  title: "",
  description: "",
  type: "fixed",
  status: "draft",
  minQuantity: 1,
  maxQuantity: null,
  maxPerItem: null,
  discountType: "none",
  discountValue: null,
  discountTiers: [],
  widgetStyle: "card",
  accentColor: DEFAULT_ACCENT,
  layout: "builder",
  startsAt: null,
  endsAt: null,
  items: [],
};

export type BundleActionResult = {
  ok: boolean;
  intent?: "save" | "delete" | "sync";
  id?: string;
  deleted?: boolean;
  discountId?: string | null;
  warning?: string;
  error?: string;
};

const MAX_TIERS = 4;

const DISCOUNT_OPTIONS: { value: BundleDiscountType; label: string }[] = [
  { value: "tiered", label: "Tiers" },
  { value: "percentage", label: "Percentage off" },
  { value: "fixed", label: "Amount off" },
  { value: "dynamic", label: "Fixed price" },
  { value: "none", label: "No discount" },
];

const STATUS_OPTIONS: {
  value: BundleState["status"];
  label: string;
  description: string;
}[] = [
  { value: "active", label: "Active", description: "Shoppers can see this bundle on your store." },
  { value: "draft", label: "Draft", description: "Hidden from your store until you set it as active." },
  { value: "archived", label: "Archived", description: "Kept for your records and hidden from your store." },
];

function tierErrors(tiers: BundleDiscountTier[]) {
  return tiers.map((tier, i) => ({
    minQuantity:
      !(tier.minQuantity >= 1) ||
      (i > 0 && !(tier.minQuantity > tiers[i - 1].minQuantity)),
    percentage:
      !(tier.percentage > 0 && tier.percentage <= 100) ||
      (i > 0 && !(tier.percentage >= tiers[i - 1].percentage)),
  }));
}

function numberOrNull(value: string): number | null {
  return value === "" ? null : Number(value);
}

function clampInt(value: number, min: number): number {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, n);
}

function clampDecimal(value: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(Math.max(n, min), max);
}

function sanitizeTiers(tiers: BundleDiscountTier[]): BundleDiscountTier[] {
  return tiers
    .map((tier) => ({
      minQuantity: clampInt(tier.minQuantity, 1),
      percentage: clampDecimal(tier.percentage, 0, 100),
    }))
    .sort((a, b) => a.minQuantity - b.minQuantity);
}

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function maxPerItemHint(form: BundleState): string {
  const most = pickableTotal(form);
  const cap = form.maxPerItem;
  const limit = !cap
    ? "Shoppers can pick the same product as many times as they like."
    : cap === 1
      ? "Each product can be picked once."
      : `Each product can be picked up to ${cap} times.`;
  if (!Number.isFinite(most) || form.items.length === 0) return limit;
  const tooFew = most < form.minQuantity;
  return `${limit} With ${form.items.length} product${
    form.items.length === 1 ? "" : "s"
  }, a box can hold up to ${most} item${most === 1 ? "" : "s"}${
    tooFew ? `, fewer than the minimum of ${form.minQuantity}.` : "."
  } A product's own Max above is used if it is lower.`;
}

function bundleRegularTotal(form: BundleState): number {
  const total = form.items.reduce((sum, item) => {
    const price = Number(item.price);
    if (!Number.isFinite(price) || price <= 0) return sum;
    const qty =
      form.type === "mix_and_match" ? item.minQuantity : item.quantity;
    return sum + price * Math.max(1, qty || 1);
  }, 0);
  return Math.round((total + Number.EPSILON) * 100) / 100;
}

export function BundleForm({
  initial,
  bundleId,
  automaticDiscountId,
}: {
  initial: BundleState;
  bundleId?: string;
  automaticDiscountId?: string | null;
}) {
  const fetcher = useFetcher<BundleActionResult>();
  const navigate = useNavigate();
  const shopify = useAppBridge();
  // Drop template notes older versions saved as the shopper description
  const [start] = useState<BundleState>(() =>
    isTemplateDescription(initial.description)
      ? { ...initial, description: "" }
      : initial,
  );
  const [form, setForm] = useState<BundleState>(start);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [autoId, setAutoId] = useState<string | null>(
    automaticDiscountId ?? null,
  );

  const [saved, setSaved] = useState<BundleState>(start);
  const [submitted, setSubmitted] = useState<BundleState | null>(null);
  const [tried, setTried] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  const isSaving = fetcher.state !== "idle";
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  useEffect(() => {
    const data = fetcher.data;
    if (!data) return;
    if (!data.ok) {
      // the server reply arrives through the fetcher, so copy it here
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (data.error) setError(data.error);
      return;
    }
    if (data.deleted) {
      shopify.toast.show("Bundle deleted");
      navigate("/app/bundles");
      return;
    }
    if (data.intent === "sync") {
      setAutoId(data.discountId ?? null);
      if (data.warning) setError(data.warning);
      shopify.toast.show(
        data.discountId ? "Discount synced to Shopify" : "Discount removed",
      );
      return;
    }
    if (data.warning) setError(data.warning);
    if (data.discountId !== undefined) setAutoId(data.discountId);
    if (submitted) setSaved(submitted);
    setTried(false);
    shopify.toast.show("Bundle saved");
    if (!bundleId && data.id) {
      navigate(`/app/bundles/${data.id}`, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.data, bundleId, navigate, shopify]);

  const update = (patch: Partial<BundleState>) =>
    setForm((f) => ({ ...f, ...patch }));

  const updateItem = (index: number, patch: Partial<BundleItemState>) =>
    setForm((f) => ({
      ...f,
      items: f.items.map((it, i) => (i === index ? { ...it, ...patch } : it)),
    }));

  const removeItem = (index: number) =>
    setForm((f) => ({ ...f, items: f.items.filter((_, i) => i !== index) }));

  const updateTier = (index: number, patch: Partial<BundleDiscountTier>) =>
    setForm((f) => ({
      ...f,
      discountTiers: f.discountTiers.map((tier, i) =>
        i === index ? { ...tier, ...patch } : tier,
      ),
    }));

  const addTier = () =>
    setForm((f) => {
      const last = f.discountTiers[f.discountTiers.length - 1];
      return {
        ...f,
        discountTiers: [
          ...f.discountTiers,
          {
            minQuantity: (last?.minQuantity ?? 0) + 1,
            percentage: Math.min(100, (last?.percentage ?? 0) + 5),
          },
        ],
      };
    });

  const removeTier = (index: number) =>
    setForm((f) => ({
      ...f,
      discountTiers: f.discountTiers.filter((_, i) => i !== index),
    }));

  const pickProducts = async () => {
    setPicking(true);
    try {
      const products = await shopify.resourcePicker({
        type: "product",
        multiple: true,
        action: "add",
      });
      if (!products || products.length === 0) return;
      setForm((f) => {
        const existing = new Set(f.items.map((i) => i.variantId ?? i.productId));
        const next = [...f.items];
        for (const product of products) {
          const variants =
            product.variants && product.variants.length > 0
              ? product.variants
              : [undefined];
          for (const variant of variants) {
            const key = variant?.id ?? product.id;
            if (existing.has(key)) continue;
            existing.add(key);
            next.push({
              productId: product.id,
              variantId: variant?.id ?? null,
              productTitle: product.title,
              variantTitle: variant?.displayName ?? variant?.title ?? null,
              imageUrl:
                variant?.image?.originalSrc ??
                product.images?.[0]?.originalSrc ??
                null,
              price: variant?.price ?? null,
              quantity: 1,
              minQuantity: 1,
              maxQuantity: null,
            });
          }
        }
        return { ...f, items: next };
      });
    } finally {
      setPicking(false);
    }
  };

  const save = () => {
    setError(null);
    setTried(true);
    const payload: BundleState = {
      ...form,
      minQuantity: clampInt(form.minQuantity, 1),
      maxQuantity:
        form.maxQuantity == null ? null : clampInt(form.maxQuantity, 1),
      maxPerItem:
        form.type !== "mix_and_match" || form.maxPerItem == null
          ? null
          : clampInt(form.maxPerItem, 1),
      discountValue:
        form.discountType === "percentage"
          ? clampDecimal(form.discountValue ?? 0, 0, 100)
          : form.discountType === "fixed" ||
              form.discountType === "dynamic"
            ? clampDecimal(form.discountValue ?? 0, 0, Number.MAX_SAFE_INTEGER)
            : null,
      discountTiers:
        form.discountType === "tiered" ? sanitizeTiers(form.discountTiers) : [],
      items: form.items.map((it) => ({
        ...it,
        quantity: clampInt(it.quantity, 1),
        minQuantity: clampInt(it.minQuantity, 1),
        maxQuantity:
          it.maxQuantity == null ? null : clampInt(it.maxQuantity, 1),
      })),
    };
    if (!payload.title.trim()) {
      setError("Title is required.");
      return;
    }
    if (payload.items.length === 0) {
      setError("Add at least one product to the bundle.");
      return;
    }
    if (
      payload.startsAt &&
      payload.endsAt &&
      new Date(payload.endsAt).getTime() <=
        new Date(payload.startsAt).getTime()
    ) {
      setError("End date must be after the start date.");
      return;
    }
    if (payload.discountType === "dynamic") {
      if (!payload.discountValue || payload.discountValue <= 0) {
        setError("Enter a final bundle price greater than 0.");
        return;
      }
      const regularTotal = bundleRegularTotal(payload);
      if (regularTotal > 0 && payload.discountValue >= regularTotal) {
        setError(
          "The final bundle price must be lower than the products' total so customers save.",
        );
        return;
      }
    }
    if (
      payload.discountType === "tiered" &&
      (payload.discountTiers.length === 0 ||
        tierErrors(form.discountTiers).some(
          (e) => e.minQuantity || e.percentage,
        ))
    ) {
      setError(
        "Each tier needs more items than the tier before it, and an equal or higher discount.",
      );
      return;
    }
    if (payload.type === "mix_and_match") {
      const most = pickableTotal(payload);
      if (payload.minQuantity > most) {
        setError(
          `Shoppers can pick at most ${most} item${most === 1 ? "" : "s"} with these limits, but the minimum is ${payload.minQuantity}. Add more products or raise "Max of each product".`,
        );
        return;
      }
      const topTier =
        payload.discountType === "tiered"
          ? Math.max(0, ...payload.discountTiers.map((t) => t.minQuantity))
          : 0;
      if (topTier > most) {
        setError(
          `Shoppers can pick at most ${most} item${most === 1 ? "" : "s"} with these limits, so the ${topTier}-item tier can never be reached. Add more products or raise "Max of each product".`,
        );
        return;
      }
    }
    setSubmitted(form);
    fetcher.submit(
      { intent: "save", payload: JSON.stringify(payload) },
      { method: "post" },
    );
  };

  const syncDiscount = () => {
    if (!bundleId) return;
    setError(null);
    fetcher.submit({ intent: "sync", id: bundleId }, { method: "post" });
  };

  const remove = () => {
    if (!bundleId) return;
    setError(null);
    fetcher.submit({ intent: "delete", id: bundleId }, { method: "post" });
  };

  const isMix = form.type === "mix_and_match";
  const errors = tierErrors(form.discountTiers);
  const titleMissing = tried && !form.title.trim();

  const applyTemplate = (key: string) => {
    const next = applyBundleTemplate(key);
    const isTemplateTitle = BUNDLE_TEMPLATES.some((t) => t.title === form.title);
    setForm({
      ...next,
      title: !form.title || isTemplateTitle ? next.title : form.title,
      // keep only a description the merchant wrote
      description: isTemplateDescription(form.description)
        ? ""
        : form.description,
      items: form.items,
      startsAt: form.startsAt,
      endsAt: form.endsAt,
    });
  };

  const changeDiscountType = (discountType: BundleDiscountType) =>
    setForm((f) => ({
      ...f,
      discountType,
      discountValue: discountType === f.discountType ? f.discountValue : null,
      discountTiers:
        discountType === "tiered" && f.discountTiers.length === 0
          ? [
              { minQuantity: 3, percentage: 10 },
              { minQuantity: 5, percentage: 15 },
            ]
          : f.discountTiers,
    }));

  const discard = () => {
    setForm(saved);
    setError(null);
    setTried(false);
  };

  const numberInput = (
    label: string,
    value: number | null,
    onChange: (value: string) => void,
    options: { invalid?: boolean; price?: boolean; placeholder?: string } = {},
  ) => (
    <input
      type="number"
      min={0}
      step="any"
      aria-label={label}
      placeholder={options.placeholder}
      aria-invalid={options.invalid || undefined}
      className={`bx-input bx-input--num${options.price ? " bx-input--price" : ""}`}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
    />
  );

  const statusTone = form.status === "active" ? " bx-badge--success" : "";

  return (
    <s-page
      heading={bundleId ? form.title || "Edit bundle" : "Create bundle"}
      inlineSize="large"
    >
      <s-link slot="breadcrumb-actions" href="/app/bundles">
        Bundles
      </s-link>
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={save}
        {...(isSaving ? { loading: true } : {})}
      >
        Save
      </s-button>

      <SaveBar id="bundle-save-bar" open={dirty}>
        <button variant="primary" onClick={save} disabled={isSaving}>
          Save
        </button>
        <button onClick={discard} disabled={isSaving}>
          Discard
        </button>
      </SaveBar>

      <div className="bx-stack">
        <div className="bx-row">
          <span className={`bx-badge${statusTone}`}>
            {STATUS_OPTIONS.find((o) => o.value === form.status)?.label}
          </span>
        </div>

        {error ? (
          <div role="alert" className="bx-banner">
            <strong>There is a problem with this bundle</strong>
            <div>{error}</div>
          </div>
        ) : null}

        <div className="bx-columns">
          <div className="bx-main bx-stack">
            {!bundleId ? (
              <div className="bx-card bx-pad">
                <h2 className="bx-title">Start from a template</h2>
                <div
                  className="bx-row"
                  role="radiogroup"
                  aria-label="Bundle template"
                  style={{ marginTop: 12 }}
                >
                  {BUNDLE_TEMPLATES.map((template) => (
                    <button
                      type="button"
                      key={template.key}
                      role="radio"
                      aria-checked={form.title === template.title}
                      className="bx-chip"
                      onClick={() => applyTemplate(template.key)}
                    >
                      {template.label}
                    </button>
                  ))}
                </div>
                <div className="bx-muted" style={{ marginTop: 10 }}>
                  {BUNDLE_TEMPLATES.find((t) => t.title === form.title)
                    ?.description ??
                    "Templates pre-fill the bundle type and discount. You can change everything."}
                </div>
              </div>
            ) : null}

            <div className="bx-card bx-pad bx-stack">
              <label className="bx-field">
                <span className="bx-title">Title</span>
                <input
                  className="bx-input"
                  aria-invalid={titleMissing || undefined}
                  value={form.title}
                  placeholder="e.g. Build your gift box"
                  onChange={(e) => update({ title: e.target.value })}
                />
                {titleMissing ? (
                  <span className="bx-error-text">Enter a bundle name</span>
                ) : null}
              </label>
              <label className="bx-field">
                <span>Description</span>
                <textarea
                  className="bx-input"
                  value={form.description}
                  placeholder="Optional description shown to customers"
                  onChange={(e) => update({ description: e.target.value })}
                />
              </label>
            </div>

            <div className="bx-card bx-pad">
              <h2 className="bx-title">Discount</h2>
              <div className="bx-muted">
                {isMix
                  ? "Shoppers pick items from a pool of products."
                  : "Shoppers buy the set of products exactly as you define it."}
              </div>

              <div
                className="bx-row"
                role="radiogroup"
                aria-label="Bundle type"
                style={{ marginTop: 12 }}
              >
                {(
                  [
                    ["mix_and_match", "Mix & match"],
                    ["fixed", "Fixed set"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    type="button"
                    key={value}
                    role="radio"
                    aria-checked={form.type === value}
                    className="bx-chip"
                    onClick={() => update({ type: value })}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div
                className="bx-row"
                role="radiogroup"
                aria-label="Discount type"
                style={{ marginTop: 8 }}
              >
                {DISCOUNT_OPTIONS.map((option) => (
                  <button
                    type="button"
                    key={option.value}
                    role="radio"
                    aria-checked={form.discountType === option.value}
                    className="bx-chip"
                    onClick={() => changeDiscountType(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              {form.discountType === "tiered" ? (
                <>
                  {form.discountTiers.map((tier, index) => {
                    const name = `Tier ${index + 1}`;
                    return (
                      <div className="bx-sentence" key={index}>
                        <span className="bx-tag">{name}</span>
                        <span>
                          {index === 0
                            ? "When a shopper picks"
                            : "Then, when they pick"}
                        </span>
                        {numberInput(
                          `Quantity for ${name}`,
                          tier.minQuantity,
                          (v) => updateTier(index, { minQuantity: Number(v) }),
                          { invalid: tried && errors[index].minQuantity },
                        )}
                        <span>items, they get</span>
                        {numberInput(
                          `Discount percent for ${name}`,
                          tier.percentage,
                          (v) => updateTier(index, { percentage: Number(v) }),
                          { invalid: tried && errors[index].percentage },
                        )}
                        <span>% off</span>
                        {form.discountTiers.length > 1 ? (
                          <button
                            type="button"
                            className="bx-icon-btn"
                            aria-label={`Remove ${name}`}
                            style={{ marginLeft: "auto" }}
                            onClick={() =>
                              setConfirmation({
                                title: `Remove ${name}?`,
                                body: "This tier will be deleted from the bundle discount.",
                                confirmLabel: "Remove",
                                onConfirm: () => removeTier(index),
                              })
                            }
                          >
                            <s-icon type="delete" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                  <div className="bx-row" style={{ marginTop: 10 }}>
                    <button
                      type="button"
                      className="bx-btn"
                      disabled={form.discountTiers.length >= MAX_TIERS}
                      onClick={addTier}
                    >
                      + Add tier
                    </button>
                    <span className="bx-muted bx-small">
                      {form.discountTiers.length} of {MAX_TIERS} tiers
                    </span>
                  </div>
                </>
              ) : null}

              {form.discountType === "percentage" ||
              form.discountType === "fixed" ? (
                <div className="bx-sentence">
                  <span>Shoppers get</span>
                  {numberInput(
                    form.discountType === "percentage"
                      ? "Percentage off"
                      : "Amount off",
                    form.discountValue,
                    (v) => update({ discountValue: numberOrNull(v) }),
                    { price: form.discountType === "fixed" },
                  )}
                  <span>
                    {form.discountType === "percentage" ? "% off" : "off"} the
                    bundle
                  </span>
                </div>
              ) : null}

              {form.discountType === "dynamic" ? (
                <>
                  <div className="bx-sentence">
                    {isMix ? (
                      <>
                        <span>When a shopper picks any</span>
                        {numberInput(
                          "Number of items",
                          form.minQuantity,
                          // one price for exactly this many items
                          (v) =>
                            update({
                              minQuantity: Number(v),
                              maxQuantity: Number(v),
                            }),
                        )}
                        <span>items, they pay</span>
                      </>
                    ) : (
                      <span>Shoppers pay</span>
                    )}
                    {numberInput(
                      "Final bundle price",
                      form.discountValue,
                      (v) => update({ discountValue: numberOrNull(v) }),
                      { price: true },
                    )}
                  </div>
                  {bundleRegularTotal(form) > 0 ? (
                    <div className="bx-muted bx-small" style={{ marginTop: 8 }}>
                      {isMix ? "Minimum picks" : "These products"} normally total{" "}
                      {bundleRegularTotal(form).toFixed(2)}.
                    </div>
                  ) : null}
                </>
              ) : null}

              {isMix ? (
                <>
                  <div style={{ marginTop: 14 }}>Shopper experience</div>
                  <div
                    className="bx-options"
                    role="radiogroup"
                    aria-label="Shopper experience"
                    style={{ marginTop: 8 }}
                  >
                    {LAYOUTS.map((layout) => (
                      <button
                        type="button"
                        key={layout.key}
                        role="radio"
                        aria-checked={form.layout === layout.key}
                        className="bx-option"
                        onClick={() => update({ layout: layout.key })}
                      >
                        {layout.label}
                        <small>{layout.description}</small>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>

            <div className="bx-card bx-clip">
              <div className="bx-between bx-pad">
                <h2 className="bx-title">
                  {isMix ? "Eligible products" : "Products in the set"}
                </h2>
                <span className="bx-muted bx-small">
                  {form.items.length} selected
                </span>
              </div>
              <div className="bx-row" style={{ padding: "0 16px 12px" }}>
                <button
                  type="button"
                  className="bx-btn bx-grow"
                  style={{ justifyContent: "flex-start" }}
                  disabled={picking}
                  onClick={pickProducts}
                >
                  <s-icon type="search" /> Search products
                </button>
                <button
                  type="button"
                  className="bx-btn"
                  disabled={picking}
                  onClick={pickProducts}
                >
                  Browse
                </button>
              </div>

              {form.items.length === 0 ? (
                <div className="bx-empty">
                  No products selected yet. Use Browse to add some.
                </div>
              ) : null}

              {form.items.map((item, index) => (
                <div
                  className="bx-product"
                  key={`${item.variantId ?? item.productId}-${index}`}
                >
                  {item.imageUrl ? (
                    <img className="bx-thumb" src={item.imageUrl} alt="" />
                  ) : (
                    <span className="bx-thumb" />
                  )}
                  <span className="bx-grow">
                    <span style={{ display: "block" }}>{item.productTitle}</span>
                    {item.variantTitle ? (
                      <span className="bx-muted bx-small">
                        {item.variantTitle}
                      </span>
                    ) : null}
                  </span>
                  <span className="bx-muted">{item.price}</span>
                  {isMix ? (
                    <span className="bx-row">
                      <span className="bx-small">Min</span>
                      {numberInput(
                        `Minimum quantity of ${item.productTitle}`,
                        item.minQuantity,
                        (v) => updateItem(index, { minQuantity: Number(v) }),
                      )}
                      <span className="bx-small">Max</span>
                      {numberInput(
                        `Maximum quantity of ${item.productTitle}`,
                        item.maxQuantity,
                        (v) =>
                          updateItem(index, { maxQuantity: numberOrNull(v) }),
                        {
                          placeholder: form.maxPerItem
                            ? String(form.maxPerItem)
                            : undefined,
                        },
                      )}
                    </span>
                  ) : (
                    <span className="bx-row">
                      <span className="bx-small">Qty</span>
                      {numberInput(
                        `Quantity of ${item.productTitle}`,
                        item.quantity,
                        (v) => updateItem(index, { quantity: Number(v) }),
                      )}
                    </span>
                  )}
                  <button
                    type="button"
                    className="bx-icon-btn"
                    aria-label={`Remove ${item.productTitle}`}
                    onClick={() =>
                      setConfirmation({
                        title: `Remove ${item.productTitle}?`,
                        body: "This product will no longer be part of the bundle. You can add it back with Browse.",
                        confirmLabel: "Remove",
                        onConfirm: () => removeItem(index),
                      })
                    }
                  >
                    <s-icon type="delete" />
                  </button>
                </div>
              ))}
            </div>

            <div className="bx-card bx-pad">
              <h2 className="bx-title">Quantity rules</h2>
              <div className="bx-muted">
                {isMix
                  ? "Customers choose items from the list above, within these limits."
                  : "Every customer receives exactly the quantities set on each product."}
              </div>
              <div className="bx-fields" style={{ marginTop: 10 }}>
                <label className="bx-field">
                  <span>Minimum items</span>
                  <input
                    type="number"
                    min={1}
                    className="bx-input"
                    value={form.minQuantity}
                    onChange={(e) =>
                      update({ minQuantity: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="bx-field">
                  <span>Maximum items (optional)</span>
                  <input
                    type="number"
                    min={1}
                    className="bx-input"
                    placeholder="No limit"
                    value={form.maxQuantity ?? ""}
                    onChange={(e) =>
                      update({ maxQuantity: numberOrNull(e.target.value) })
                    }
                  />
                </label>
                {isMix ? (
                  <label className="bx-field">
                    <span>Max of each product (optional)</span>
                    <input
                      type="number"
                      min={1}
                      className="bx-input"
                      placeholder="No limit"
                      value={form.maxPerItem ?? ""}
                      onChange={(e) =>
                        update({ maxPerItem: numberOrNull(e.target.value) })
                      }
                    />
                  </label>
                ) : null}
              </div>
              {isMix ? (
                <>
                  <label className="bx-row" style={{ marginTop: 10, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={form.maxPerItem === 1}
                      onChange={(e) =>
                        update({ maxPerItem: e.target.checked ? 1 : null })
                      }
                    />
                    <span>Unique products only (one of each)</span>
                  </label>
                  <div className="bx-muted bx-small" style={{ marginTop: 4 }}>
                    {maxPerItemHint(form)}
                  </div>
                </>
              ) : null}
            </div>

            <div className="bx-card bx-pad">
              <h2 className="bx-title">Schedule</h2>
              <div className="bx-muted">Leave both empty to run indefinitely.</div>
              <div className="bx-fields" style={{ marginTop: 10 }}>
                {(
                  [
                    ["startsAt", "Starts at"],
                    ["endsAt", "Ends at"],
                  ] as const
                ).map(([key, label]) => (
                  <label className="bx-field" key={key}>
                    <span>{label}</span>
                    <input
                      type="datetime-local"
                      className="bx-input"
                      value={toLocalInput(form[key])}
                      onChange={(e) =>
                        update({ [key]: fromLocalInput(e.target.value) })
                      }
                    />
                  </label>
                ))}
              </div>
              {form.startsAt || form.endsAt ? (
                <button
                  type="button"
                  className="bx-btn bx-btn--link"
                  onClick={() => update({ startsAt: null, endsAt: null })}
                >
                  Clear schedule
                </button>
              ) : null}
            </div>
          </div>

          <div className="bx-side bx-stack">
            <div className="bx-card bx-pad">
              <h2 className="bx-title">Status</h2>
              <div role="radiogroup" aria-label="Status">
                {STATUS_OPTIONS.map((option) => (
                  // eslint-disable-next-line jsx-a11y/label-has-associated-control
                  <label
                    key={option.value}
                    className="bx-check"
                    style={{ alignItems: "flex-start", paddingTop: 8 }}
                  >
                    <input
                      type="radio"
                      name="bundle-status"
                      checked={form.status === option.value}
                      onChange={() => update({ status: option.value })}
                    />
                    <span>
                      <strong style={{ display: "block", fontWeight: 550 }}>
                        {option.label}
                      </strong>
                      <span className="bx-muted">{option.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="bx-card bx-pad">
              <h2 className="bx-title">Widget design</h2>
              <div
                className="bx-options"
                role="radiogroup"
                aria-label="Widget style"
                style={{ marginTop: 12 }}
              >
                {WIDGET_STYLES.map((style) => (
                  <button
                    type="button"
                    key={style.key}
                    role="radio"
                    aria-checked={form.widgetStyle === style.key}
                    className="bx-option"
                    onClick={() => update({ widgetStyle: style.key })}
                  >
                    <svg
                      width="48"
                      height="32"
                      viewBox="0 0 48 32"
                      fill="none"
                      stroke="#616161"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d={style.icon} />
                    </svg>
                    {style.label}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 14 }}>Accent color</div>
              <div
                className="bx-row"
                role="radiogroup"
                aria-label="Accent color"
                style={{ marginTop: 8 }}
              >
                {ACCENTS.map((accent) => (
                  <button
                    type="button"
                    key={accent.key}
                    role="radio"
                    aria-checked={form.accentColor === accent.key}
                    aria-label={accent.label}
                    className="bx-swatch"
                    onClick={() => update({ accentColor: accent.key })}
                  >
                    <span style={{ background: accent.color }} />
                  </button>
                ))}
                {(() => {
                  const custom = !ACCENTS.some((a) => a.key === form.accentColor);
                  const current = resolveAccent(form.accentColor).color;
                  return (
                    <label
                      className={`bx-swatch bx-swatch--custom${custom ? " is-selected" : ""}`}
                      title="Custom color"
                    >
                      <span style={custom ? { background: current } : undefined} />
                      <input
                        type="color"
                        aria-label="Custom accent color"
                        value={current}
                        onChange={(e) =>
                          update({ accentColor: normalizeAccent(e.target.value) })
                        }
                      />
                    </label>
                  );
                })()}
              </div>
              <div className="bx-row" style={{ marginTop: 8, alignItems: "center" }}>
                <span className="bx-muted bx-small">Hex</span>
                <input
                  key={form.accentColor}
                  className="bx-input bx-hex"
                  aria-label="Accent color hex code"
                  defaultValue={resolveAccent(form.accentColor).color}
                  maxLength={7}
                  spellCheck={false}
                  onBlur={(e) => {
                    const raw = e.target.value.trim().replace(/^#?/, "#");
                    if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) {
                      // Not a hex colour: put the current one back
                      e.target.value = resolveAccent(form.accentColor).color;
                      return;
                    }
                    update({ accentColor: normalizeAccent(raw) });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                />
              </div>
            </div>

            <div className="bx-card bx-pad">
              <h2 className="bx-title">Storefront preview</h2>
              <WidgetPreview form={form} />
              <div className="bx-muted bx-small" style={{ marginTop: 10 }}>
                Shows where you place the app block on the product page.
              </div>
            </div>

            {bundleId ? (
              <div className="bx-card bx-pad bx-stack">
                <div className="bx-between">
                  <h2 className="bx-title">Shopify discount</h2>
                  <span
                    className={`bx-badge${autoId ? " bx-badge--success" : " bx-badge--warning"}`}
                  >
                    {autoId ? "Live" : saved.status === "active" ? "Not synced" : "Off"}
                  </span>
                </div>
                <div className="bx-muted">
                  {dirty
                    ? "Save your changes before syncing."
                    : saved.status === "active"
                      ? "Sync to create or update the automatic discount."
                      : "Only active bundles have a discount in Shopify."}
                </div>
                <button
                  type="button"
                  className="bx-btn"
                  disabled={
                    isSaving || dirty || (saved.status !== "active" && !autoId)
                  }
                  onClick={syncDiscount}
                >
                  {autoId &&
                  (form.discountType === "none" || saved.status !== "active")
                    ? "Remove Shopify discount"
                    : "Sync discount to Shopify"}
                </button>
                <button
                  type="button"
                  className="bx-btn bx-btn--link"
                  style={{ color: "#8e1f0b" }}
                  disabled={isSaving}
                  onClick={() =>
                    setConfirmation({
                      title: "Delete this bundle?",
                      body: "This also removes its Shopify discount and cannot be undone.",
                      confirmLabel: "Delete",
                      onConfirm: remove,
                    })
                  }
                >
                  Delete bundle
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <ConfirmDialog
        confirmation={confirmation}
        onClose={() => setConfirmation(null)}
      />
    </s-page>
  );
}
