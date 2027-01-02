(() => {
  const API = "api.php";
  const UNDO_KEY = "nieder.wishlist.undo";
  const TOAST_MS = 5000;
  // Cards show whole dollars: "$14.81" -> "$15", "$1,249.95" -> "$1,250". Ranges and "$25+" keep their shape.
  const roundPrice = (text) =>
    String(text || "").replace(/(\d{1,3}(?:,\d{3})+|\d+)\.\d+/g, (match) => Math.round(Number(match.replace(/,/g, ""))).toLocaleString("en-US"));

  const grid = document.querySelector("[data-wishlist-grid]");
  const status = document.querySelector("[data-wishlist-status]");
  const shell = document.querySelector(".wishlist-shell");
  const template = document.getElementById("wishlist-item-template");
  const toast = document.querySelector("[data-wishlist-toast]");
  const toastText = document.querySelector("[data-wishlist-toast-text]");
  const toastUndo = document.querySelector("[data-wishlist-toast-undo]");
  if (!grid || !template) return;

  const SORT_KEY = "nieder.wishlist.sort";
  const BOUGHT_OPEN_KEY = "nieder.wishlist.boughtOpen";
  const sortSelect = document.querySelector("[data-wishlist-sort]");
  let sortMode = "featured";
  try {
    const saved = window.localStorage.getItem(SORT_KEY);
    if (["featured", "default", "oldest", "price-asc", "price-desc"].includes(saved)) sortMode = saved;
  } catch (error) {
    // Storage can be blocked; fall back to the default order.
  }
  if (sortSelect) sortSelect.value = sortMode;

  // The "Already bought" section starts collapsed; each visitor's choice is remembered.
  let boughtOpen = false;
  try {
    boughtOpen = window.localStorage.getItem(BOUGHT_OPEN_KEY) === "1";
  } catch (error) {
    // Storage can be blocked; stay collapsed.
  }

  // "$1,299.99" -> 1299.99; a range like "$25–$1,000" sorts by its low end;
  // items without a price count as $0.
  const priceValue = (item) => {
    const match = String(item.price || "").match(/\d[\d,]*(?:\.\d+)?/);
    const number = match ? parseFloat(match[0].replace(/,/g, "")) : NaN;
    return Number.isFinite(number) ? number : 0;
  };
  const byNewest = (a, b) => String(b.created).localeCompare(String(a.created));
  const byOldest = (a, b) => byNewest(b, a);
  const sortItems = (list) => {
    if (sortMode === "featured") {
      // Hearted items first, then the collection's drag order in Raindrop;
      // items without a rank fall back to newest first.
      const rank = (item) => (Number.isInteger(item.rank) ? item.rank : Infinity);
      return list.sort(
        (a, b) =>
          Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || rank(a) - rank(b) || byNewest(a, b)
      );
    }
    if (sortMode === "default") return list.sort(byNewest);
    if (sortMode === "oldest") return list.sort(byOldest);
    const direction = sortMode === "price-asc" ? 1 : -1;
    return list.sort((a, b) => {
      const pa = priceValue(a);
      const pb = priceValue(b);
      return pa === pb ? byNewest(a, b) : (pa - pb) * direction;
    });
  };

  let items = [];
  let formToken = "";
  let needsPassphrase = false;
  const PASSPHRASE_KEY = "wishlist-passphrase";
  const savedPassphrase = () => {
    try {
      return window.localStorage.getItem(PASSPHRASE_KEY) || "";
    } catch (error) {
      return "";
    }
  };
  const savePassphrase = (value) => {
    try {
      if (value) window.localStorage.setItem(PASSPHRASE_KEY, value);
      else window.localStorage.removeItem(PASSPHRASE_KEY);
    } catch (error) {
      // Private browsing: they'll just type it again next time.
    }
  };
  let toastTimer = 0;
  let toastUndoId = 0;

  const readUndo = () => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(UNDO_KEY) || "{}");
      const now = Date.now() / 1000;
      return Object.fromEntries(Object.entries(parsed).filter(([, v]) => v && v.exp > now));
    } catch (error) {
      return {};
    }
  };

  const writeUndo = (map) => {
    try {
      window.localStorage.setItem(UNDO_KEY, JSON.stringify(map));
    } catch (error) {
      // Storage can be unavailable (private mode); undo then only works from the toast.
    }
  };

  // Keeps undo tokens in memory too, so undo still works when storage is blocked.
  const undoTokens = readUndo();
  const setUndo = (id, token, exp) => {
    undoTokens[id] = { token, exp };
    writeUndo(undoTokens);
  };
  const clearUndo = (id) => {
    delete undoTokens[id];
    writeUndo(undoTokens);
  };
  const undoFor = (id) => {
    const entry = undoTokens[id];
    return entry && entry.exp > Date.now() / 1000 ? entry : null;
  };

  const setStatus = (text, html) => {
    if (!status) return;
    if (html) status.innerHTML = html;
    else status.textContent = text || "";
  };

  const showToast = (text, undoId) => {
    window.clearTimeout(toastTimer);
    toastText.textContent = text;
    toastUndoId = undoId || 0;
    toastUndo.hidden = !toastUndoId;
    toast.hidden = false;
    const hide = () => {
      if (toast.contains(document.activeElement)) {
        toastTimer = window.setTimeout(hide, 2000);
        return;
      }
      toast.hidden = true;
    };
    toastTimer = window.setTimeout(hide, TOAST_MS);
  };

  const api = async (body) => {
    const options = body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, formToken }),
        }
      : { headers: { Accept: "application/json" } };
    let response;
    try {
      response = await fetch(API, { cache: "no-store", credentials: "same-origin", ...options });
    } catch (error) {
      return { ok: false, status: 0, message: "Couldn't reach the server. Check your connection and try again." };
    }
    let data = {};
    try {
      data = await response.json();
    } catch (error) {
      data = {};
    }
    return { ...data, ok: response.ok && data.ok !== false, status: response.status };
  };

  const boughtLabel = (item) => (item.from ? `Bought · from ${item.from}` : "Bought");

  const renderItem = (item) => {
    const node = template.content.firstElementChild.cloneNode(true);
    node.dataset.id = String(item.id);
    node.classList.toggle("is-bought", item.bought);

    const link = node.querySelector(".wishlist-item-link");
    if (/^https?:\/\//i.test(item.link)) link.href = item.link;

    const media = node.querySelector(".wishlist-item-media");
    const img = media.querySelector("img");
    if (item.image) {
      img.src = item.image;
      img.addEventListener("error", () => {
        img.remove();
        media.classList.add("is-empty");
      });
    } else {
      img.remove();
      media.classList.add("is-empty");
    }

    node.querySelector(".wishlist-item-store").textContent = item.store || "";
    node.querySelector(".wishlist-item-title").textContent = item.title || item.link;

    const price = node.querySelector(".wishlist-item-price");
    if (item.price) {
      price.textContent = roundPrice(item.price);
      price.hidden = false;
    }
    const note = node.querySelector(".wishlist-item-note");
    if (item.note) {
      note.textContent = item.note;
      note.hidden = false;
    }
    const description = node.querySelector(".wishlist-item-description");
    if (item.description && item.description !== item.title) {
      description.textContent = item.description;
      description.hidden = false;
    }

    const buyButton = node.querySelector('[data-action="open"]');
    const undoButton = node.querySelector('[data-action="undo"]');
    const boughtText = node.querySelector(".wishlist-item-bought");
    buyButton.setAttribute("aria-label", `I bought this: ${item.title}`);

    if (item.bought) {
      buyButton.hidden = true;
      boughtText.hidden = false;
      boughtText.textContent = boughtLabel(item);
      undoButton.hidden = !undoFor(item.id);
      undoButton.setAttribute("aria-label", `Undo bought: ${item.title}`);
    }

    buyButton.addEventListener("click", () => openBuy(item));

    const historyButton = node.querySelector('[data-action="history"]');
    if (item.bought) {
      historyButton.remove();
    } else {
      historyButton.hidden = !hasHistory(item.link);
      historyButton.dataset.link = item.link;
      historyButton.setAttribute("aria-label", `Price history: ${item.title}`);
      historyButton.title = "Price history";
      historyButton.addEventListener("click", () => openHistory(item));
    }

    undoButton.addEventListener("click", () => undoBought(item.id, undoButton));
    return node;
  };

  const render = () => {
    // Newest first by default, matching Raindrop; bought items always stay at the bottom.
    const open = sortItems(items.filter((item) => !item.bought));
    const bought = sortItems(items.filter((item) => item.bought));
    const fragment = document.createDocumentFragment();
    open.forEach((item) => fragment.appendChild(renderItem(item)));
    if (bought.length) {
      const divider = document.createElement("li");
      divider.className = "wishlist-divider";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "wishlist-divider-toggle";
      toggle.setAttribute("aria-expanded", String(boughtOpen));
      toggle.setAttribute("aria-controls", "wishlist-grid");
      toggle.textContent = `Already bought (${bought.length})`;
      toggle.addEventListener("click", () => {
        boughtOpen = !boughtOpen;
        try {
          window.localStorage.setItem(BOUGHT_OPEN_KEY, boughtOpen ? "1" : "0");
        } catch (error) {
          // Not remembered; the toggle still works on this page.
        }
        toggle.setAttribute("aria-expanded", String(boughtOpen));
        grid.querySelectorAll(".wishlist-item.is-bought").forEach((node) => {
          node.hidden = !boughtOpen;
        });
      });
      divider.appendChild(toggle);
      fragment.appendChild(divider);
      bought.forEach((item) => {
        const node = renderItem(item);
        node.hidden = !boughtOpen;
        fragment.appendChild(node);
      });
    }
    grid.replaceChildren(fragment);
    if (!items.length) setStatus("Nothing on the list right now.");
    else setStatus(open.length ? "" : "Everything has been bought. Thank you!");
  };

  const replaceItem = (next) => {
    items = items.map((item) => (item.id === next.id ? { ...item, ...next } : item));
  };

  const load = async () => {
    const result = await api();
    shell?.setAttribute("aria-busy", "false");
    if (!result.ok) {
      grid.replaceChildren();
      setStatus(
        "",
        'The list didn\'t load. Try again in a minute, or browse it on <a href="https://niederme.raindrop.page/wishlist-71964337">Raindrop</a>.'
      );
      return false;
    }
    items = Array.isArray(result.items) ? result.items : [];
    formToken = result.formToken || "";
    needsPassphrase = Boolean(result.needsPassphrase);
    render();
    revealHistoryButtons();
    lastLoaded = Date.now();
    return true;
  };

  // Coming back to a tab left open for a while quietly picks up changes made in
  // Raindrop: no skeletons, and nothing changes while a modal is open.
  let lastLoaded = 0;
  const QUIET_REFRESH_MS = 60000;
  const quietRefresh = async () => {
    if (document.hidden || !lastLoaded || Date.now() - lastLoaded < QUIET_REFRESH_MS) return;
    if (document.querySelector("dialog[open]")) return;
    lastLoaded = Date.now();
    const result = await api();
    if (!result.ok || !Array.isArray(result.items) || document.querySelector("dialog[open]")) return;
    formToken = result.formToken || formToken;
    needsPassphrase = Boolean(result.needsPassphrase);
    reportPromise = null;
    if (JSON.stringify(result.items) !== JSON.stringify(items)) {
      items = result.items;
      render();
    }
    revealHistoryButtons();
  };
  document.addEventListener("visibilitychange", quietRefresh);
  window.addEventListener("focus", quietRefresh);

  // Like the site's gallery modal, a click outside the panel closes it.
  const closeOnBackdrop = (target) => {
    target.addEventListener("click", (event) => {
      if (event.target !== target) return;
      const box = target.getBoundingClientRect();
      const inside =
        event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      if (!inside) target.close();
    });
  };

  // Price history: the store price, one point a day, fetched from the price report on first open.
  const historyDialog = document.querySelector("[data-history-dialog]");
  const SVG_NS = "http://www.w3.org/2000/svg";
  let reportPromise = null;
  let reportByLink = null;
  // The chart button only shows on items that have saved store prices.
  const hasHistory = (link) => {
    const entry = reportByLink && reportByLink.get(link);
    return Boolean(entry && entry.history && entry.history.length);
  };
  const revealHistoryButtons = () =>
    loadReport().then((byLink) => {
      if (!byLink) return;
      reportByLink = byLink;
      grid.querySelectorAll('[data-action="history"]').forEach((button) => {
        button.hidden = !hasHistory(button.dataset.link);
      });
    });
  const loadReport = () => {
    if (!reportPromise) {
      reportPromise = fetch(`${API}?price_report=1`, { cache: "no-store", credentials: "same-origin" })
        .then((response) => response.json())
        .then((report) => {
          const byLink = new Map();
          (report.items || []).forEach((entry) => byLink.set(entry.link, entry));
          return byLink;
        })
        .catch(() => {
          reportPromise = null;
          return null;
        });
    }
    return reportPromise;
  };

  const money = (value) =>
    "$" + Number(value).toLocaleString("en-US", { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const dayLabel = (day) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const svgNode = (tag, attrs) => {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  };

  const drawHistory = (history) => {
    const width = 352;
    const height = 160;
    const left = 48;
    const right = 8;
    const top = 10;
    const bottom = 24;
    const DAY = 86400000;
    const svg = svgNode("svg", { viewBox: `0 0 ${width} ${height}`, role: "img" });
    const values = history.map((point) => point[1]);
    let min = Math.min(...values);
    let max = Math.max(...values);
    // Keep some headroom so a flat or single price sits mid-graph.
    if (max - min < max * 0.1) {
      const mid = (max + min) / 2;
      min = mid * 0.9;
      max = mid * 1.1;
    }
    const times = history.map((point) => Date.parse(`${point[0]}T00:00:00Z`));
    const first = times[0];
    const last = times[times.length - 1];
    // The time axis always spans at least 30 days, so early days fill in from the left.
    const end = Math.max(last, first + 29 * DAY);
    const x = (t) => left + ((t - first) / (end - first)) * (width - left - right);
    const y = (v) => top + (1 - (v - min) / (max - min)) * (height - top - bottom);

    [max, (max + min) / 2, min].forEach((value) => {
      svg.appendChild(svgNode("line", { class: "grid", x1: left, x2: width - right, y1: y(value), y2: y(value) }));
      const label = svgNode("text", { class: "label", x: left - 8, y: y(value) + 4, "text-anchor": "end" });
      label.textContent = money(Math.round(value));
      svg.appendChild(label);
    });
    svg.appendChild(svgNode("line", { class: "axis", x1: left, x2: left, y1: top, y2: height - bottom }));

    const lastPoint = history[history.length - 1];
    if (history.length > 1) {
      const d = history.map((point, i) => `${i ? "L" : "M"}${x(times[i]).toFixed(1)},${y(point[1]).toFixed(1)}`).join(" ");
      svg.appendChild(svgNode("path", { class: "line", d }));
    }
    svg.appendChild(svgNode("circle", { class: "dot", cx: x(last), cy: y(lastPoint[1]), r: 4 }));

    const startLabel = svgNode("text", { class: "label", x: left, y: height - 6, "text-anchor": "start" });
    startLabel.textContent = dayLabel(history[0][0]);
    svg.appendChild(startLabel);
    const endLabel = svgNode("text", { class: "label", x: width - right, y: height - 6, "text-anchor": "end" });
    endLabel.textContent = dayLabel(new Date(end).toISOString().slice(0, 10));
    svg.appendChild(endLabel);
    svg.setAttribute(
      "aria-label",
      history.length === 1
        ? `First saved price: ${money(lastPoint[1])} on ${dayLabel(lastPoint[0])}`
        : `Price went from ${money(history[0][1])} on ${dayLabel(history[0][0])} to ${money(lastPoint[1])} on ${dayLabel(lastPoint[0])}`
    );
    return svg;
  };

  const openHistory = async (item) => {
    if (!historyDialog) return;
    const q = (selector) => historyDialog.querySelector(selector);
    const chart = q("[data-history-chart]");
    const stats = q("[data-history-stats]");
    const text = q("[data-history-text]");
    q("[data-history-store]").textContent = item.store || "";
    q("[data-history-title]").textContent = item.title;
    q("[data-history-now]").textContent = item.price || "";
    chart.replaceChildren();
    stats.replaceChildren();
    text.textContent = "";
    const skeleton = document.createElement("div");
    skeleton.className = "wishlist-skeleton-block wishlist-history-skeleton";
    skeleton.setAttribute("aria-label", "Loading price history");
    skeleton.setAttribute("role", "img");
    chart.appendChild(skeleton);
    if (!historyDialog.open) historyDialog.showModal();

    const report = await loadReport();
    chart.replaceChildren();
    if (!report) {
      text.textContent = "Couldn't load the price history. Try again in a minute.";
      return;
    }
    const entry = report.get(item.link);
    const history = (entry && entry.history) || [];
    if (!history.length) {
      text.textContent = entry && entry.checked_at
        ? "This store blocks automatic price checks, so there's no history yet."
        : "No prices saved yet. They're checked once a day.";
      return;
    }
    if (entry.current != null) q("[data-history-now]").textContent = money(entry.current);
    chart.appendChild(drawHistory(history));
    const addStat = (label, value) => {
      if (value == null || value === "") return;
      const wrap = document.createElement("div");
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = value;
      wrap.append(dt, dd);
      stats.appendChild(wrap);
    };
    const days = history.length;
    if (days > 1) {
      addStat("Usual", entry.usual != null ? money(entry.usual) : null);
      addStat("Lowest", entry.lowest != null ? money(entry.lowest) : null);
    }
    if (entry.drop_pct > 0) addStat("Below usual", `${Math.round(entry.drop_pct)}%`);
    text.textContent =
      (days === 1
        ? `Tracking started ${dayLabel(history[0][0])}. The store price is checked once a day, so the graph fills in from here.`
        : `${days} days of store prices, checked once a day.`);
  };

  if (historyDialog) {
    historyDialog.querySelector('[data-action="close"]').addEventListener("click", () => historyDialog.close());
    closeOnBackdrop(historyDialog);
  }

  const dialog = document.querySelector("[data-buy-dialog]");
  const dialogForm = dialog.querySelector("form");
  const dialogItem = dialog.querySelector("[data-buy-item]");
  const dialogError = dialog.querySelector("[data-buy-error]");
  const passphraseField = dialog.querySelector("[data-buy-passphrase]");
  let buyingItem = null;
  let lastFrom = "";

  const showDialogError = (text) => {
    dialogError.textContent = text;
    dialogError.hidden = !text;
  };

  const showPassphraseField = (show) => {
    passphraseField.hidden = !show;
  };

  // "I bought this" opens the modal: From, then the passphrase when it's needed and not yet remembered.
  const openBuy = (item) => {
    buyingItem = item;
    dialogItem.textContent = item.title;
    dialogForm.elements.from.value = lastFrom;
    dialogForm.elements.passphrase.value = "";
    dialogForm.elements.website.value = "";
    showDialogError("");
    showPassphraseField(needsPassphrase && !savedPassphrase());
    dialogForm.querySelectorAll("button").forEach((button) => (button.disabled = false));
    dialog.showModal();
    dialogForm.elements.from.focus();
  };

  dialog.querySelector('[data-action="cancel"]').addEventListener("click", () => dialog.close());
  closeOnBackdrop(dialog);

  dialog.addEventListener("close", () => {
    const id = buyingItem?.id;
    buyingItem = null;
    if (id) grid.querySelector(`[data-id="${id}"] [data-action="open"]`)?.focus();
  });

  dialogForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (buyingItem) markBought(buyingItem);
  });

  const markBought = async (item) => {
    const typed = !passphraseField.hidden;
    const passphrase = needsPassphrase ? (typed ? dialogForm.elements.passphrase.value : savedPassphrase()) : "";
    if (typed && !passphrase.trim()) {
      showDialogError("Enter the passphrase.");
      dialogForm.elements.passphrase.focus();
      return;
    }
    const from = dialogForm.elements.from.value;
    const buttons = dialogForm.querySelectorAll("button");
    buttons.forEach((button) => (button.disabled = true));
    showDialogError("");
    const result = await api({
      action: "buy",
      id: item.id,
      from,
      passphrase,
      website: dialogForm.elements.website.value,
    });
    buttons.forEach((button) => (button.disabled = false));

    if (result.ok && result.item) {
      if (needsPassphrase) savePassphrase(passphrase);
      lastFrom = from.trim();
      buyingItem = null;
      dialog.close();
      setUndo(item.id, result.undoToken, result.undoExpiresAt);
      replaceItem(result.item);
      render();
      showToast(`Marked “${item.title}” as bought.`, item.id);
      toastUndo.focus({ preventScroll: true });
      return;
    }
    if (result.status === 409) {
      dialog.close();
      await load();
      showToast(result.message || "Someone already marked this one.");
      return;
    }
    if (result.error === "bad_passphrase") {
      savePassphrase("");
      showPassphraseField(true);
      showDialogError(result.message || "That passphrase doesn't match.");
      dialogForm.elements.passphrase.select();
      return;
    }
    showDialogError(result.message || "That didn't go through. Try again.");
  };

  const undoBought = async (id, button) => {
    const entry = undoFor(id);
    if (!entry) {
      showToast("This can no longer be undone from here.");
      return;
    }
    if (button) button.disabled = true;
    const result = await api({ action: "undo", id, undoToken: entry.token });
    if (button) button.disabled = false;

    if (result.ok && result.item) {
      clearUndo(id);
      replaceItem(result.item);
      render();
      toast.hidden = true;
      showToast("Undone. It's back on the list.");
      grid.querySelector(`[data-id="${id}"] [data-action="open"]`)?.focus();
      return;
    }
    if (result.status === 403 || result.status === 409) {
      clearUndo(id);
      await load();
    }
    showToast(result.message || "Undo didn't go through. Try again.");
  };

  // Store prices are fetched a few at a time on the server. While the page is
  // open, nudge that along in the background and fill in prices as they arrive.
  const refreshPrices = async (round = 0) => {
    if (round >= 12 || document.hidden) return;
    let result = {};
    try {
      const response = await fetch(`${API}?refresh_prices=1`, { cache: "no-store", credentials: "same-origin" });
      result = await response.json();
    } catch (error) {
      return;
    }
    if (result.refreshed > 0) {
      const latest = await api();
      if (latest.ok && Array.isArray(latest.items)) {
        latest.items.forEach((next) => {
          const current = items.find((item) => item.id === next.id);
          if (!current || current.price === next.price) return;
          current.price = next.price;
          const label = grid.querySelector(`[data-id="${next.id}"] .wishlist-item-price`);
          if (label) {
            label.textContent = roundPrice(next.price);
            label.hidden = !next.price;
          }
        });
      }
    }
    if (result.refreshed > 0 || result.busy) {
      window.setTimeout(() => refreshPrices(round + 1), 50000);
    }
  };

  sortSelect?.addEventListener("change", () => {
    sortMode = sortSelect.value;
    try {
      window.localStorage.setItem(SORT_KEY, sortMode);
    } catch (error) {
      // Not remembered; the choice still applies on this page.
    }
    render();
  });

  toastUndo.addEventListener("click", () => {
    if (toastUndoId) undoBought(toastUndoId, toastUndo);
  });

  load().then((loaded) => {
    if (loaded) refreshPrices();
  });
})();
