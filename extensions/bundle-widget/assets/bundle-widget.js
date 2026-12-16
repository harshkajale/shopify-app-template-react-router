(function () {
  "use strict";

  if (window.__bundleWidgetLoaded) return;
  window.__bundleWidgetLoaded = true;

  // Keep in step with ACCENTS in app/lib/widget-options.ts
  var ACCENTS = {
    yellow: ["#ffee00", "#fffbd6"],
    blue: ["#1f5fd1", "#eaf0fb"],
    black: ["#1a1a1a", "#f1f1ef"],
    green: ["#2f7a4f", "#e6f2ea"],
    clay: ["#b4532f", "#f8e8e0"],
  };
  var DEFAULT_ACCENT = "yellow";

  // Keep in step with resolveAccent in app/lib/widget-options.ts
  function toHex(value) {
    var v = String(value || "").trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(v)) return v;
    if (/^#[0-9a-f]{3}$/.test(v)) return "#" + v[1] + v[1] + v[2] + v[2] + v[3] + v[3];
    return null;
  }

  function luminance(hex) {
    function channel(i) {
      var c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
    return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  }

  function mixWithWhite(hex, amount) {
    var out = "#";
    [1, 3, 5].forEach(function (i) {
      var c = parseInt(hex.slice(i, i + 2), 16);
      var v = Math.round(255 - (255 - c) * amount).toString(16);
      out += v.length < 2 ? "0" + v : v;
    });
    return out;
  }

  function resolveAccent(value) {
    var preset = Object.prototype.hasOwnProperty.call(ACCENTS, value) ? ACCENTS[value] : null;
    var hex = preset ? null : toHex(value);
    if (!preset && !hex) preset = ACCENTS[DEFAULT_ACCENT];
    var color = preset ? preset[0] : hex;
    var tint = preset ? preset[1] : mixWithWhite(hex, 0.14);
    var light = 1.05 / (luminance(color) + 0.05) < 3;
    return {
      color: color,
      tint: tint,
      on: light ? "#1a1a1a" : "#ffffff",
      ink: light ? "#1a1a1a" : color,
    };
  }
  var STYLES = ["card", "minimal", "banner", "list", "tiers"];
  var SLOTS = 3;
  var GRID_ICON =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/>' +
    '<rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/></svg>';
  var LIST_ICON =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M4 6h16M4 12h16M4 18h16"/></svg>';

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatMoney(value) {
    if (value == null || value === "") return "";
    var amount = Number(value);
    if (!Number.isFinite(amount)) return String(value);
    try {
      var currency =
        (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) ||
        "USD";
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: currency,
      }).format(amount);
    } catch (error) {
      return String(value);
    }
  }

  function rootPath() {
    return (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  }

  function sortedTiers(bundle) {
    if (bundle.discountType !== "tiered") return [];
    return (bundle.discountTiers || []).filter(function (tier) {
      return tier.minQuantity > 0 && tier.percentage > 0;
    }).sort(function (a, b) {
      return a.minQuantity - b.minQuantity;
    });
  }

  function variantLabel(item) {
    var variant = String(item.variantTitle || "").trim();
    var product = String(item.productTitle || "").trim();
    if (product && variant.toLowerCase().indexOf(product.toLowerCase() + " - ") === 0) {
      variant = variant.slice(product.length + 3).trim();
    }
    return /(^|\s-\s)default title$/i.test(variant) ? "" : variant;
  }

  function itemName(item) {
    var variant = variantLabel(item);
    return item.productTitle + (variant ? " - " + variant : "");
  }

  // Quantity of each item, in the same order as bundle.items
  function quantities(state) {
    var bundle = state.bundle;
    if (bundle.type === "mix_and_match") return state.counts;
    return bundle.items.map(function (item) {
      return item.quantity || 1;
    });
  }

  function totals(state) {
    var bundle = state.bundle;
    var qty = quantities(state);
    var count = 0;
    var subtotal = 0;
    bundle.items.forEach(function (item, i) {
      count += qty[i];
      subtotal += (Number(item.price) || 0) * qty[i];
    });

    var value = Number(bundle.discountValue) || 0;
    var percent = 0;
    var discount = 0;
    var reached = bundle.type !== "mix_and_match" || count >= (bundle.minQuantity || 1);

    if (bundle.discountType === "tiered") {
      sortedTiers(bundle).forEach(function (tier) {
        if (count >= tier.minQuantity) percent = tier.percentage;
      });
      discount = (subtotal * percent) / 100;
    } else if (reached && bundle.discountType === "percentage") {
      percent = value;
      discount = (subtotal * percent) / 100;
    } else if (reached && bundle.discountType === "fixed") {
      discount = Math.min(value, subtotal);
    } else if (reached && bundle.discountType === "dynamic" && value > 0) {
      discount = Math.max(0, subtotal - value);
    }

    discount = Math.round(discount * 100) / 100;
    return {
      count: count,
      subtotal: subtotal,
      percent: percent,
      discount: discount,
      total: subtotal - discount,
    };
  }

  function badgeText(bundle) {
    var value = Number(bundle.discountValue) || 0;
    var tiers = sortedTiers(bundle);
    if (tiers.length) {
      var best = Math.max.apply(
        null,
        tiers.map(function (tier) {
          return tier.percentage;
        }),
      );
      return (tiers.length > 1 ? "Save up to " : "Save ") + best + "%";
    }
    if (bundle.discountType === "percentage" && value) return "Save " + value + "%";
    if (bundle.discountType === "fixed" && value) return formatMoney(value) + " off";
    if (bundle.discountType === "dynamic" && value) return "For " + formatMoney(value);
    return "";
  }

  // Keep offerLine and tierRows in step with app/lib/bundle-pricing.ts
  function setSize(bundle) {
    if (bundle.type === "mix_and_match") return bundle.items.length;
    return bundle.items.reduce(function (n, item) {
      return n + Math.max(1, item.quantity || 1);
    }, 0);
  }

  function offerLine(bundle) {
    var isMix = bundle.type === "mix_and_match";
    var value = Number(bundle.discountValue) || 0;
    var min = Math.max(1, bundle.minQuantity || 1);
    var tiers = sortedTiers(bundle);
    if (tiers.length) {
      var verb = isMix ? "Pick" : "Buy";
      return tiers
        .map(function (tier, i) {
          return (i === 0 ? verb + " " : "") + tier.minQuantity + " to save " + tier.percentage + "%";
        })
        .join(", or ");
    }
    if (bundle.discountType === "percentage" && value > 0) {
      if (!isMix) return "Buy these together and save " + value + "%";
      return min > 1
        ? "Pick " + min + " or more items to save " + value + "%"
        : "Save " + value + "% on every item you pick";
    }
    if (bundle.discountType === "fixed" && value > 0) {
      if (!isMix) return "Buy these together and save " + formatMoney(value);
      return min > 1
        ? "Pick " + min + " or more items and get " + formatMoney(value) + " off"
        : "Get " + formatMoney(value) + " off your box";
    }
    if (bundle.discountType === "dynamic" && value > 0) {
      return isMix
        ? "Pick any " + min + " items for " + formatMoney(value)
        : "Get all " + setSize(bundle) + " for " + formatMoney(value);
    }
    return isMix ? "Choose your own items" : "Buy these together";
  }

  function tierRows(bundle) {
    var isMix = bundle.type === "mix_and_match";
    var value = Number(bundle.discountValue) || 0;
    var min = Math.max(1, bundle.minQuantity || 1);
    var tiers = sortedTiers(bundle);
    if (tiers.length) {
      return tiers.map(function (tier) {
        return [tier.minQuantity + " items", tier.percentage + "% off"];
      });
    }
    if (!(value > 0)) return [];
    var label = !isMix ? "Whole bundle" : min > 1 ? min + "+ items" : "Every item";
    if (bundle.discountType === "percentage") return [[label, value + "% off"]];
    if (bundle.discountType === "fixed") return [[label, formatMoney(value) + " off"]];
    if (bundle.discountType === "dynamic") {
      return [[isMix ? "Any " + min + " items" : "All " + setSize(bundle) + " items", formatMoney(value)]];
    }
    return [];
  }

  // The merchant's own description, shown under the offer
  function descriptionHtml(bundle) {
    var text = String(bundle.description || "").trim();
    return text ? '<p class="bb-bundle__note">' + escapeHtml(text) + "</p>" : "";
  }

  function image(item, showImages, className) {
    if (showImages && item.imageUrl) {
      return (
        '<img class="' + className + '" src="' + escapeHtml(item.imageUrl) +
        '" alt="" loading="lazy">'
      );
    }
    return '<span class="' + className + ' bb-placeholder"></span>';
  }

  function slot(item, showImages) {
    if (!item) {
      return '<div class="bb-slot bb-slot--empty"><span aria-hidden="true">+</span><span>Empty</span></div>';
    }
    return (
      '<div class="bb-slot">' +
      image(item, showImages, "bb-slot__image") +
      "<span>" + escapeHtml(itemName(item)) + "</span>" +
      "</div>"
    );
  }

  function summary(label) {
    return (
      '<div class="bb-summary">' +
      '<div class="bb-summary__row"><span>Subtotal</span><span data-subtotal></span></div>' +
      '<div class="bb-summary__row"><span data-discount-label></span><span data-discount></span></div>' +
      '<div class="bb-summary__row bb-summary__total"><span>Total</span><span data-total></span></div>' +
      '<p class="bb-error" role="alert" data-error hidden></p>' +
      '<p class="bb-note" role="status" data-added hidden></p>' +
      '<button type="button" class="bb-btn bb-btn--primary" data-add>' +
      escapeHtml(label) +
      "</button>" +
      "</div>"
    );
  }

  function stepper(item, index) {
    var name = escapeHtml(itemName(item));
    return (
      '<div class="bb-stepper">' +
      '<button type="button" data-step="-1" data-index="' + index +
      '" aria-label="Remove one ' + name + '">&minus;</button>' +
      '<span data-count="' + index + '" aria-live="polite">0</span>' +
      '<button type="button" data-step="1" data-index="' + index +
      '" aria-label="Add one ' + name + '">+</button>' +
      "</div>"
    );
  }

  function picker(state, heading) {
    var bundle = state.bundle;
    var tiers = sortedTiers(bundle);
    var chips = tiers
      .map(function (tier) {
        return (
          '<span class="bb-chip" data-tier="' + tier.minQuantity + '">' +
          tier.minQuantity + " items: " + tier.percentage + "% off</span>"
        );
      })
      .join("");

    // An inline list picks with a single add / added button, not a stepper.
    // The builder screen keeps steppers, as in the design.
    var compact = state.style === "list" && bundle.layout === "inline";
    var products = bundle.items
      .map(function (item, i) {
        return (
          '<li class="bb-product" data-product="' + i + '">' +
          image(item, state.showImages, "bb-product__image") +
          '<div class="bb-product__info">' +
          '<span class="bb-product__title">' + escapeHtml(itemName(item)) + "</span>" +
          '<span class="bb-muted">' + escapeHtml(formatMoney(item.price)) + "</span>" +
          "</div>" +
          (compact
            ? '<button type="button" class="bb-rows__add" data-toggle="' + i +
              '" aria-pressed="false" aria-label="Add ' + escapeHtml(itemName(item)) +
              '">+</button>'
            : stepper(item, i)) +
          "</li>"
        );
      })
      .join("");

    return (
      '<div class="bb-builder">' +
      '<div class="bb-builder__main">' +
      (heading
        ? '<h2 class="bb-builder__title">' + escapeHtml(bundle.title) + "</h2>" +
          '<p class="bb-muted">' + escapeHtml(offerLine(bundle)) + "</p>" +
          descriptionHtml(bundle)
        : "") +
      '<p class="bb-progress__count" data-progress-count></p>' +
      '<div class="bb-progress__track"><div data-progress-fill></div></div>' +
      (chips ? '<div class="bb-progress__chips">' + chips + "</div>" : "") +
      '<p class="bb-progress__msg" role="status" data-progress-msg></p>' +
      '<p class="bb-full" role="status" data-full hidden>Your box is full. Remove an item to swap it for another.</p>' +
      (compact
        ? '<ul class="bb-products bb-products--compact" data-products data-view-mode="list">'
        : '<div class="bb-toolbar">' +
          '<span class="bb-muted">' + bundle.items.length + " products</span>" +
          '<div class="bb-toggle" role="group" aria-label="Product layout">' +
          '<button type="button" data-view="grid" aria-label="Grid view" aria-pressed="true">' +
          GRID_ICON + "</button>" +
          '<button type="button" data-view="list" aria-label="List view" aria-pressed="false">' +
          LIST_ICON + "</button>" +
          "</div></div>" +
          '<ul class="bb-products" data-products data-view-mode="grid">') +
      products + "</ul>" +
      "</div>" +
      summary(state.buttonLabel) +
      "</div>"
    );
  }

  function teaser(state) {
    var bundle = state.bundle;
    var style = state.style;
    var isMix = bundle.type === "mix_and_match";
    var badge = badgeText(bundle);
    var rows = tierRows(bundle);

    var html =
      '<div class="bb-bundle__head">' +
      '<h3 class="bb-bundle__title">' + escapeHtml(bundle.title) + "</h3>" +
      (badge && style !== "minimal" && style !== "tiers"
        ? '<span class="bb-badge">' + escapeHtml(badge) + "</span>"
        : "") +
      "</div>";

    if (style === "tiers" && rows.length) {
      html +=
        '<div class="bb-tiers">' +
        rows
          .map(function (row) {
            return (
              "<div><span>" + escapeHtml(row[0]) + "</span><strong>" +
              escapeHtml(row[1]) + "</strong></div>"
            );
          })
          .join("") +
        "</div>";
    } else {
      html += '<p class="bb-bundle__desc">' + escapeHtml(offerLine(bundle)) + "</p>";
    }
    html += descriptionHtml(bundle);

    if (style === "list" || (!isMix && (style === "banner" || style === "tiers"))) {
      html +=
        '<ul class="bb-rows">' +
        bundle.items
          .map(function (item, i) {
            return (
              "<li>" +
              image(item, state.showImages, "bb-rows__image") +
              '<div class="bb-product__info"><span class="bb-product__title">' +
              escapeHtml(itemName(item)) +
              '</span><span class="bb-muted">' + escapeHtml(formatMoney(item.price)) +
              "</span></div>" +
              (isMix
                ? '<button type="button" class="bb-rows__add" data-pick="' + i +
                  '" aria-label="Add ' + escapeHtml(itemName(item)) + '">+</button>'
                : '<span class="bb-muted">&times;' + (item.quantity || 1) + "</span>") +
              "</li>"
            );
          })
          .join("") +
        "</ul>";
    } else if (style === "card" || style === "minimal") {
      // mix-and-match slots are filled in by update()
      html +=
        '<div class="bb-slots"' + (isMix ? " data-slots" : "") + ">" +
        (isMix
          ? ""
          : bundle.items
              .map(function (item) {
                return slot(item, state.showImages);
              })
              .join("")) +
        "</div>";
    }

    if (isMix) {
      var label = state.style === "tiers" ? "Choose items" : "Start box";
      html += '<button type="button" class="bb-btn bb-btn--action" data-open>' + label + "</button>";
    } else {
      html += summary(state.buttonLabel);
    }
    return html;
  }

  function renderBundle(state) {
    var bundle = state.bundle;
    var accent = resolveAccent(bundle.accentColor);
    var isMix = bundle.type === "mix_and_match";
    var isInline = isMix && bundle.layout === "inline";

    var card = document.createElement("article");
    card.className = "bb-bundle bb-bundle--" + state.style + (isInline ? " bb-bundle--inline" : "");
    card.style.setProperty("--bb-accent", accent.color);
    card.style.setProperty("--bb-tint", accent.tint);
    card.style.setProperty("--bb-on", accent.on);
    card.style.setProperty("--bb-ink", accent.ink);

    if (isInline) {
      card.innerHTML = picker(state, true);
    } else {
      card.innerHTML =
        '<div class="bb-teaser">' + teaser(state) + "</div>" +
        (isMix
          ? '<dialog class="bb-dialog" aria-label="' + escapeHtml(bundle.title) + '">' +
            '<button type="button" class="bb-back" data-close>&lsaquo; Back to product</button>' +
            picker(state, true) +
            "</dialog>"
          : "");
    }
    return card;
  }

  function setText(card, selector, text) {
    var node = card.querySelector(selector);
    if (node) node.textContent = text;
  }

  function update(card, state) {
    var bundle = state.bundle;
    var sum = totals(state);

    setText(card, "[data-subtotal]", formatMoney(sum.subtotal));
    setText(
      card,
      "[data-discount-label]",
      "Bundle discount" + (sum.percent ? " (" + sum.percent + "%)" : ""),
    );
    setText(card, "[data-discount]", (sum.discount > 0 ? "-" : "") + formatMoney(sum.discount));
    setText(card, "[data-total]", formatMoney(sum.total));

    if (bundle.type !== "mix_and_match") return;

    var max = bundle.maxQuantity || 0;
    var min = bundle.minQuantity || 1;
    var tiers = sortedTiers(bundle);
    var topTier = tiers.length ? tiers[tiers.length - 1].minQuantity : 0;
    var goal = max || topTier || min;
    var full = max > 0 && sum.count >= max;

    // Without a maximum, shoppers may keep adding past the top tier, so
    // say how many they have rather than "6 of 5 picked"
    setText(
      card,
      "[data-progress-count]",
      max || sum.count < goal
        ? sum.count + " of " + goal + " picked"
        : sum.count + (sum.count === 1 ? " item" : " items") + " picked",
    );
    var fill = card.querySelector("[data-progress-fill]");
    if (fill) fill.style.width = Math.min(100, (sum.count / goal) * 100) + "%";

    var next = null;
    var current = null;
    tiers.forEach(function (tier) {
      if (sum.count >= tier.minQuantity) current = tier;
      else if (!next) next = tier;
    });
    Array.prototype.forEach.call(card.querySelectorAll("[data-tier]"), function (chip) {
      var tier = Number(chip.getAttribute("data-tier"));
      chip.classList.toggle("is-active", sum.count >= tier);
    });

    var message = "";
    if (next) {
      message =
        (current ? current.percentage + "% off unlocked. " : "") +
        "Add " + (next.minQuantity - sum.count) + " more " +
        (current ? "for " : "to unlock ") + next.percentage + "% off";
    } else if (current) {
      message = current.percentage + "% off unlocked";
    } else if (sum.count < min) {
      message = "Add " + (min - sum.count) + " more to complete your box";
    }
    setText(card, "[data-progress-msg]", message);

    var fullNote = card.querySelector("[data-full]");
    if (fullNote) fullNote.hidden = !full;

    bundle.items.forEach(function (item, i) {
      var qty = state.counts[i];
      setText(card, '[data-count="' + i + '"]', qty);
      var row = card.querySelector('[data-product="' + i + '"]');
      if (!row) return;
      row.classList.toggle("is-picked", qty > 0);
      var toggle = row.querySelector("[data-toggle]");
      if (toggle) {
        var name = itemName(item);
        toggle.textContent = qty > 0 ? "✓" : "+";
        toggle.setAttribute("aria-pressed", String(qty > 0));
        toggle.setAttribute("aria-label", (qty > 0 ? "Remove " : "Add ") + name);
        toggle.disabled = !item.variantId || (qty === 0 && full);
        return;
      }
      row.querySelector('[data-step="-1"]').disabled = qty === 0;
      row.querySelector('[data-step="1"]').disabled =
        !item.variantId || full || (item.maxQuantity > 0 && qty >= item.maxQuantity);
    });

    var slots = card.querySelector("[data-slots]");
    if (slots) {
      var picked = [];
      bundle.items.forEach(function (item, i) {
        for (var n = 0; n < state.counts[i] && picked.length < SLOTS; n++) picked.push(item);
      });
      var html = "";
      for (var s = 0; s < SLOTS; s++) html += slot(picked[s], state.showImages);
      slots.innerHTML = html;
    }
  }

  function change(state, index, delta) {
    var bundle = state.bundle;
    var item = bundle.items[index];
    var next = state.counts[index] + delta;
    if (!item || !item.variantId || next < 0) return;
    if (delta > 0) {
      if (item.maxQuantity && next > item.maxQuantity) return;
      if (bundle.maxQuantity && totals(state).count >= bundle.maxQuantity) return;
    }
    state.counts[index] = next;
  }

  async function fetchBundles(container) {
    var proxy = container.getAttribute("data-proxy") || "/apps/bundle-builder";
    var matchProduct = container.getAttribute("data-match-product") === "true";
    var productId = container.getAttribute("data-product-id");

    var url = new URL(proxy, window.location.origin);
    if (matchProduct && productId) {
      url.searchParams.set("product_id", productId);
    }

    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, 20000);
    var response = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      credentials: "same-origin",
      signal: controller.signal,
    }).finally(function () {
      clearTimeout(timer);
    });
    if (!response.ok) {
      throw new Error("Bundle data request failed");
    }
    var data = await response.json();
    return Array.isArray(data.bundles) ? data.bundles : [];
  }

  function buildItems(state) {
    var bundle = state.bundle;
    var parentVariantId = bundle.parentVariantId;
    if (!parentVariantId) {
      throw new Error("This bundle is not available yet.");
    }

    if (bundle.type === "mix_and_match") {
      var total = totals(state).count;
      var minQuantity = bundle.minQuantity || 1;
      if (total < minQuantity) {
        throw new Error(
          "Pick at least " + minQuantity + " items to add your bundle to the cart. " +
            "You have " + total + " so far.",
        );
      }
      if (bundle.maxQuantity && total > bundle.maxQuantity) {
        throw new Error("Choose at most " + bundle.maxQuantity + " items.");
      }
    }

    var groupId =
      bundle.id + ":" + Date.now().toString(36) + ":" + Math.random().toString(36).slice(2, 8);
    var qty = quantities(state);
    var lines = [];

    bundle.items.forEach(function (item, i) {
      if (!item.variantId || qty[i] <= 0) return;
      lines.push({
        id: Number(item.variantId),
        quantity: qty[i],
        properties: {
          _bundle_group: groupId,
          _bundle_parent_variant: parentVariantId,
          _bundle_title: bundle.title,
          _bundle_id: bundle.id,
        },
      });
    });

    if (lines.length === 0) {
      throw new Error("This bundle has no available products.");
    }
    return lines;
  }

  async function addToCart(items) {
    var response = await fetch(rootPath() + "cart/add.js", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      credentials: "same-origin",
      body: JSON.stringify({ items: items }),
    });

    if (!response.ok) {
      var detail = null;
      try {
        detail = await response.json();
      } catch (error) {
        detail = null;
      }
      throw new Error(
        (detail && (detail.description || detail.message)) ||
          "Could not add this bundle to the cart.",
      );
    }

    return response.json();
  }

  function track(container, data) {
    // Merchants previewing in the theme editor are not shoppers
    if (window.Shopify && window.Shopify.designMode) return;
    try {
      var proxy = container.getAttribute("data-proxy") || "/apps/bundle-builder";
      var url = new URL(proxy, window.location.origin).toString();
      var payload = JSON.stringify(data);

      if (navigator.sendBeacon) {
        navigator.sendBeacon(url, new Blob([payload], { type: "application/json" }));
      } else {
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          keepalive: true,
          body: payload,
        });
      }
    } catch (error) {
      // Tracking must never block the add-to-cart flow.
    }
  }

  function trackAdd(container, state) {
    var sum = totals(state);
    track(container, {
      type: "add_to_cart",
      bundleId: state.bundle.id,
      // what the shopper pays, after the bundle discount
      value: Math.round(sum.total * 100) / 100,
      items: sum.count,
    });
  }

  // Count a view once the bundle is actually on screen
  function trackView(container, card, bundleId) {
    var send = function () {
      track(container, { type: "view", bundleId: bundleId });
    };
    if (!("IntersectionObserver" in window)) {
      send();
      return;
    }
    var observer = new IntersectionObserver(
      function (entries) {
        if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
        observer.disconnect();
        send();
      },
      { threshold: 0.4 },
    );
    observer.observe(card);
  }

  // Bring the theme's cart icon up to date without a page reload
  async function refreshCart() {
    try {
      var cart = await fetch(rootPath() + "cart.js", {
        headers: { Accept: "application/json" },
        credentials: "same-origin",
      }).then(function (r) {
        return r.json();
      });
      var count = cart.item_count;

      Array.prototype.forEach.call(document.querySelectorAll("[data-cart-count]"), function (node) {
        node.textContent = count;
      });

      // Dawn and most Online Store 2.0 themes render the icon as a section
      var bubble = document.getElementById("cart-icon-bubble");
      if (bubble) {
        var sections = await fetch(rootPath() + "?sections=cart-icon-bubble", {
          credentials: "same-origin",
        }).then(function (r) {
          return r.ok ? r.json() : null;
        });
        var html = sections && sections["cart-icon-bubble"];
        if (html) {
          var doc = new DOMParser().parseFromString(html, "text/html");
          var inner = doc.querySelector(".shopify-section");
          if (inner) bubble.innerHTML = inner.innerHTML;
        }
      }

      // Let themes and other apps refresh their own cart UI
      ["cart:refresh", "cart:updated", "bundle:added"].forEach(function (name) {
        document.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: { cart: cart } }));
      });
    } catch (error) {
      // The bundle is already in the cart; a stale icon is not worth an error.
    }
  }

  async function submit(container, card, state, button, openCart) {
    var errorBox = card.querySelector("[data-error]");
    var addedBox = card.querySelector("[data-added]");
    var label = button.textContent;
    errorBox.hidden = true;
    addedBox.hidden = true;
    button.disabled = true;
    button.textContent = "Adding…";

    try {
      var items = buildItems(state);
      await addToCart(items);
      trackAdd(container, state);

      if (openCart) {
        window.location.href = rootPath() + "cart";
        return;
      }

      refreshCart();
      var sum = totals(state);
      addedBox.textContent =
        "Bundle of " + sum.count + " items added to cart. Total " + formatMoney(sum.total) + ".";
      addedBox.hidden = false;
    } catch (error) {
      errorBox.textContent = (error && error.message) || "Something went wrong.";
      errorBox.hidden = false;
    }
    button.textContent = label;
    button.disabled = false;
  }

  function bind(container, card, state, openCart) {
    var dialog = card.querySelector("dialog");

    function open() {
      if (dialog && !dialog.open) dialog.showModal();
    }

    card.addEventListener("click", function (event) {
      var target = event.target.closest("button");
      if (!target || !card.contains(target)) return;

      if (target.hasAttribute("data-open")) {
        open();
      } else if (target.hasAttribute("data-close")) {
        dialog.close();
      } else if (target.hasAttribute("data-add")) {
        submit(container, card, state, target, openCart);
      } else if (target.hasAttribute("data-view")) {
        var mode = target.getAttribute("data-view");
        card.querySelector("[data-products]").setAttribute("data-view-mode", mode);
        Array.prototype.forEach.call(card.querySelectorAll("[data-view]"), function (other) {
          other.setAttribute("aria-pressed", String(other === target));
        });
      } else if (
        target.hasAttribute("data-step") ||
        target.hasAttribute("data-pick") ||
        target.hasAttribute("data-toggle")
      ) {
        var picking = target.hasAttribute("data-pick");
        var toggling = target.hasAttribute("data-toggle");
        var index = Number(
          target.getAttribute(picking ? "data-pick" : toggling ? "data-toggle" : "data-index"),
        );
        var delta = picking
          ? 1
          : toggling
            ? (state.counts[index] > 0 ? -state.counts[index] : 1)
            : Number(target.getAttribute("data-step"));
        change(state, index, delta);
        card.querySelector("[data-error]").hidden = true;
        card.querySelector("[data-added]").hidden = true;
        update(card, state);
        if (picking) open();
      }
    });
  }

  function init() {
    Array.prototype.forEach.call(
      document.querySelectorAll("[data-bundle-widget]"),
      initWidget,
    );
  }

  async function initWidget(container) {
    if (container.__bundleWidgetStarted) return;
    container.__bundleWidgetStarted = true;

    var list = container.querySelector("[data-bundle-list]");
    if (!list) return;

    var openCart = container.getAttribute("data-open-cart") === "true";
    var showImages = container.getAttribute("data-show-images") !== "false";
    var buttonLabel = container.getAttribute("data-button-label") || "Add bundle to cart";
    var productId = container.getAttribute("data-product-id");

    var bundles;
    try {
      bundles = await fetchBundles(container);
    } catch (error) {
      list.innerHTML = '<p class="bb-widget__status">Unable to load bundles right now.</p>';
      return;
    }

    if (bundles.length === 0) {
      // Shoppers see nothing, but say why to the merchant in the theme editor
      if (window.Shopify && window.Shopify.designMode) {
        list.innerHTML =
          '<p class="bb-widget__status">' +
          (container.getAttribute("data-match-product") === "true" && productId
            ? "No active bundle includes this product. Preview a product that is in one of your bundles. Shoppers see nothing here."
            : "You have no active bundles to show. Shoppers see nothing here.") +
          "</p>";
        return;
      }
      container.hidden = true;
      return;
    }

    list.innerHTML = "";
    bundles.forEach(function (bundle) {
      // A new box starts with the product being viewed
      var seeded = false;
      var state = {
        bundle: bundle,
        style: STYLES.indexOf(bundle.widgetStyle) >= 0 ? bundle.widgetStyle : "card",
        showImages: showImages,
        buttonLabel: buttonLabel,
        counts: bundle.items.map(function (item) {
          if (seeded || !item.variantId || item.productId !== productId) return 0;
          seeded = true;
          return 1;
        }),
      };
      var card = renderBundle(state);
      list.appendChild(card);
      bind(container, card, state, openCart);
      update(card, state);
      trackView(container, card, bundle.id);
    });
  }

  // The theme editor re-renders sections without reloading the page
  document.addEventListener("shopify:section:load", function (event) {
    if (event.target.querySelector("[data-bundle-widget]")) init();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
