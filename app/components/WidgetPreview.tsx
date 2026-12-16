import { useEffect, useState } from "react";

import { resolveAccent } from "../lib/widget-options";
import {
  badgeText,
  boxProgress,
  itemCap,
  offerLine,
  plainMoney as money,
  priceBundle,
  sortedTiers,
  tierRows,
} from "../lib/bundle-pricing";
import { isTemplateDescription } from "../lib/bundle-templates";
import type { BundleItemState, BundleState } from "./BundleForm";

type Note = { kind: "error" | "ok"; text: string } | null;

function Thumb({ item, className }: { item?: BundleItemState; className: string }) {
  return item?.imageUrl ? (
    <img className={className} src={item.imageUrl} alt="" />
  ) : (
    <span className={`${className} bx-pv-blank`} />
  );
}

/**
 * A clickable copy of the storefront widget. Shoppers' actions are simulated
 * here: nothing is added to a cart.
 */
export function WidgetPreview({ form }: { form: BundleState }) {
  const accent = resolveAccent(form.accentColor);
  const style = form.widgetStyle;
  const isMix = form.type === "mix_and_match";
  const inline = isMix && form.layout === "inline";
  const compact = inline && style === "list";

  const [counts, setCounts] = useState<number[]>([]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<Note>(null);

  // A new box starts with the product being viewed, as on the storefront
  const itemKey = form.items.map((i) => i.variantId ?? i.productId).join("|");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCounts(form.items.map((_, i) => (i === 0 ? 1 : 0)));
    setOpen(false);
    setNote(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, isMix, form.layout, form.maxPerItem]);

  const qty = (i: number) =>
    isMix ? (counts[i] ?? 0) : Math.max(1, form.items[i]?.quantity || 1);
  const lines = form.items.map((item, i) => ({
    price: Number(item.price),
    qty: qty(i),
  }));
  const sum = priceBundle(form, lines);
  const progress = boxProgress(form, sum.count);
  const setSize = form.items.reduce(
    (n, item) => n + Math.max(1, item.quantity || 1),
    0,
  );
  const itemCount = isMix ? form.items.length : setSize;

  const name = form.title.trim() || "Your bundle";
  const badge = badgeText(form);
  const offer = offerLine(form, itemCount);
  const rows = tierRows(form, itemCount);
  const description = isTemplateDescription(form.description)
    ? ""
    : form.description.trim();
  const tiers = sortedTiers(form);

  const step = (index: number, delta: number) => {
    setNote(null);
    setCounts((current) => {
      const item = form.items[index];
      const value = (current[index] ?? 0) + delta;
      if (!item || value < 0) return current;
      if (delta > 0) {
        const cap = itemCap(form.maxPerItem, item.maxQuantity);
        if (cap && value > cap) return current;
        const total = current.reduce((a, b) => a + b, 0);
        if (form.maxQuantity && total >= form.maxQuantity) return current;
      }
      const next = form.items.map((_, i) => current[i] ?? 0);
      next[index] = value;
      return next;
    });
  };

  const addToCart = () => {
    const min = form.minQuantity || 1;
    if (form.items.length === 0) {
      setNote({ kind: "error", text: "Add products to the bundle first." });
    } else if (isMix && sum.count < min) {
      setNote({
        kind: "error",
        text: `Pick at least ${min} items to add your bundle to the cart. You have ${sum.count} so far.`,
      });
    } else {
      setNote({
        kind: "ok",
        text: `Preview only. A shopper would add ${sum.count} items for ${money(sum.total)}.`,
      });
    }
  };

  const accentButton = (label: string, onClick: () => void, solid = true) => (
    <button
      type="button"
      className="bx-preview-btn"
      onClick={onClick}
      style={{
        borderColor: solid ? accent.color : accent.ink,
        background: solid ? accent.color : "#fff",
        color: solid ? accent.on : accent.ink,
      }}
    >
      {label}
    </button>
  );

  const summary = (
    <div className="bx-pv-summary">
      <div className="bx-between">
        <span>Subtotal</span>
        <span>{money(sum.subtotal)}</span>
      </div>
      <div className="bx-between">
        <span>Bundle discount{sum.percent ? ` (${sum.percent}%)` : ""}</span>
        <span>
          {sum.discount > 0 ? "-" : ""}
          {money(sum.discount)}
        </span>
      </div>
      <div className="bx-between bx-pv-total">
        <span>Total</span>
        <span>{money(sum.total)}</span>
      </div>
      {note ? (
        <div
          role={note.kind === "error" ? "alert" : "status"}
          className={`bx-pv-note${note.kind === "error" ? " bx-pv-note--error" : ""}`}
          style={note.kind === "ok" ? { background: accent.tint } : undefined}
        >
          {note.text}
        </div>
      ) : null}
      {accentButton("Add bundle to cart", addToCart)}
    </div>
  );

  // The box builder screen, or the inline picker
  const builder = (
    <div className="bx-pv-builder">
      {open ? (
        <button type="button" className="bx-pv-back" onClick={() => setOpen(false)}>
          ‹ Back to product
        </button>
      ) : null}
      <strong className="bx-pv-title">{name}</strong>
      <div className="bx-muted">{offer}</div>
      <div className="bx-pv-count">{progress.countText}</div>
      <div className="bx-pv-track">
        <div style={{ width: `${progress.pct}%`, background: accent.color }} />
      </div>
      {tiers.length ? (
        <div className="bx-row bx-pv-chips">
          {tiers.map((t) => {
            const on = sum.count >= t.minQuantity;
            return (
              <span
                key={t.minQuantity}
                className="bx-pv-chip"
                style={on ? { background: accent.tint, color: accent.ink } : undefined}
              >
                {t.minQuantity} items: {t.percentage}% off
              </span>
            );
          })}
        </div>
      ) : null}
      {progress.message ? (
        <div role="status" className="bx-pv-msg">
          {progress.message}
        </div>
      ) : null}
      {progress.full ? (
        <div className="bx-pv-note">
          Your box is full. Remove an item to swap it for another.
        </div>
      ) : null}
      <div className="bx-pv-products">
        {form.items.map((item, i) => {
          const q = counts[i] ?? 0;
          const cap = itemCap(form.maxPerItem, item.maxQuantity);
          const itemFull = progress.full || Boolean(cap && q >= cap);
          return (
            <div
              className="bx-preview-row"
              key={`${item.variantId ?? item.productId}-${i}`}
              style={q > 0 && !compact ? { boxShadow: `inset 3px 0 0 ${accent.ink}` } : undefined}
            >
              <Thumb item={item} className="bx-thumb" />
              <span className="bx-grow">
                {item.productTitle}
                <br />
                <span className="bx-muted">{item.price}</span>
              </span>
              {compact ? (
                <button
                  type="button"
                  className="bx-preview-add"
                  aria-pressed={q > 0}
                  aria-label={`${q > 0 ? "Remove" : "Add"} ${item.productTitle}`}
                  disabled={q === 0 && progress.full}
                  onClick={() => step(i, q > 0 ? -q : 1)}
                  style={{
                    borderColor: q > 0 ? accent.color : accent.ink,
                    background: q > 0 ? accent.color : "#fff",
                    color: q > 0 ? accent.on : accent.ink,
                  }}
                >
                  {q > 0 ? "✓" : "+"}
                </button>
              ) : (
                <span className="bx-pv-stepper">
                  <button
                    type="button"
                    aria-label={`Remove one ${item.productTitle}`}
                    disabled={q === 0}
                    onClick={() => step(i, -1)}
                  >
                    −
                  </button>
                  <span aria-live="polite">{q}</span>
                  <button
                    type="button"
                    aria-label={`Add one ${item.productTitle}`}
                    disabled={itemFull}
                    onClick={() => step(i, 1)}
                  >
                    +
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>
      {summary}
    </div>
  );

  if (form.items.length === 0) {
    return (
      <div className="bx-preview bx-muted">
        Add products to see the storefront preview.
      </div>
    );
  }

  if (inline || open) {
    return <div className="bx-preview">{builder}</div>;
  }

  // Teaser on the product page
  const banner = style === "banner";
  const picked: BundleItemState[] = [];
  form.items.forEach((item, i) => {
    for (let n = 0; n < qty(i) && picked.length < 3; n++) picked.push(item);
  });
  const slotItems = isMix ? picked : form.items.slice(0, 3);
  const showRows = style === "list" || (!isMix && (banner || style === "tiers"));

  return (
    <div
      className={`bx-preview bx-preview--${style}`}
      style={banner ? { background: accent.color, color: accent.on } : undefined}
    >
      <div className="bx-between">
        <strong style={{ fontSize: 14 }}>{name}</strong>
        {badge && style !== "minimal" && style !== "tiers" ? (
          <span
            className="bx-preview-badge"
            style={{ background: banner ? "#fff" : accent.tint, color: accent.ink }}
          >
            {badge}
          </span>
        ) : null}
      </div>

      {style === "tiers" && rows.length ? (
        <div className="bx-stack" style={{ gap: 6, marginTop: 10 }}>
          {rows.map((row) => (
            <div
              key={row.label}
              className="bx-between"
              style={{ padding: "8px 10px", borderRadius: 8, background: accent.tint }}
            >
              <span>{row.label}</span>
              <strong style={{ color: accent.ink }}>{row.value}</strong>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ marginTop: 6 }}>{offer}</div>
      )}
      {description ? (
        <div className="bx-pv-desc" style={banner ? { color: accent.on } : undefined}>
          {description}
        </div>
      ) : null}

      {style === "card" || style === "minimal" ? (
        <div className="bx-preview-tiles">
          {[0, 1, 2].map((index) =>
            isMix ? (
              <button
                type="button"
                key={index}
                className="bx-pv-slot"
                aria-label={slotItems[index] ? slotItems[index].productTitle : "Empty slot, open the box builder"}
                onClick={() => setOpen(true)}
              >
                {slotItems[index] ? (
                  <Thumb item={slotItems[index]} className="bx-pv-slot-img" />
                ) : (
                  <span className="bx-empty-tile" />
                )}
              </button>
            ) : slotItems[index] ? (
              <Thumb key={index} item={slotItems[index]} className="bx-pv-slot-img" />
            ) : (
              <span key={index} className="bx-empty-tile" />
            ),
          )}
        </div>
      ) : null}

      {showRows ? (
        <div className={banner ? "bx-pv-rows-banner" : undefined}>
          {form.items.map((item, i) => (
            <div className="bx-preview-row" key={`${item.variantId ?? item.productId}-${i}`}>
              <Thumb item={item} className="bx-thumb" />
              <span className="bx-grow">
                {item.productTitle}
                <br />
                <span className="bx-muted">{item.price}</span>
              </span>
              {isMix ? (
                <button
                  type="button"
                  className="bx-preview-add"
                  aria-label={`Add ${item.productTitle}`}
                  style={{ borderColor: accent.ink, color: accent.ink }}
                  onClick={() => {
                    step(i, 1);
                    setOpen(true);
                  }}
                >
                  +
                </button>
              ) : (
                <span className="bx-muted">×{Math.max(1, item.quantity || 1)}</span>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {isMix ? (
        style === "minimal" ? (
          <button
            type="button"
            className="bx-pv-link"
            style={{ color: accent.ink }}
            onClick={() => setOpen(true)}
          >
            Start box →
          </button>
        ) : (
          <button
            type="button"
            className="bx-preview-btn"
            onClick={() => setOpen(true)}
            style={{
              borderColor: banner ? "#fff" : style === "card" ? accent.ink : accent.color,
              background: banner ? "#fff" : style === "card" ? "#fff" : accent.color,
              color: banner || style === "card" ? accent.ink : accent.on,
            }}
          >
            {style === "tiers" ? "Choose items" : "Start box"}
          </button>
        )
      ) : (
        <div className={banner ? "bx-pv-rows-banner" : undefined}>{summary}</div>
      )}
    </div>
  );
}
