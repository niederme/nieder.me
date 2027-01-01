(() => {
  const API = "api.php";
  const UNDO_KEY = "nieder.wishlist.undo";
  const TOAST_MS = 9000;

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
      price.textContent = item.price;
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
    return true;
  };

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

  // "I bought this" opens the modal: From, plus the passphrase when it's needed and not yet remembered.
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
    (passphraseField.hidden ? dialogForm.elements.from : dialogForm.elements.passphrase).focus();
  };

  dialog.querySelector('[data-action="cancel"]').addEventListener("click", () => dialog.close());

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
      toastUndo.focus();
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
            label.textContent = next.price || "";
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
