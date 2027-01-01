(() => {
  const list = document.getElementById("prices-list");
  const status = document.getElementById("prices-status");
  const SVG = "http://www.w3.org/2000/svg";
  const money = (value) =>
    value == null
      ? ""
      : "$" + value.toLocaleString("en-US", { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const shortDate = (day) =>
    new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  const svgEl = (tag, attrs) => {
    const node = document.createElementNS(SVG, tag);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  };

  const noteAmount = (text) => {
    const match = /^\$?([\d,]+(?:\.\d+)?)$/.exec((text || "").trim());
    return match ? Number(match[1].replace(/,/g, "")) : null;
  };

  function chart(history, note) {
    const width = 300;
    const height = 96;
    const pad = 6;
    const svg = svgEl("svg", { class: "price-chart", viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: "none", role: "img" });
    const values = history.map((point) => point[1]);
    if (note != null) values.push(note);
    if (!values.length) return null;
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (max - min < max * 0.02) {
      min -= max * 0.05;
      max += max * 0.05;
    }
    const days = history.map((point) => Date.parse(point[0] + "T00:00:00Z"));
    const first = days.length ? Math.min(...days) : 0;
    const last = days.length ? Math.max(...days) : 0;
    const x = (t) => (last === first ? width / 2 : pad + ((t - first) / (last - first)) * (width - pad * 2));
    const y = (v) => pad + (1 - (v - min) / (max - min)) * (height - pad * 2);

    svg.appendChild(svgEl("line", { class: "axis", x1: 0, x2: width, y1: height, y2: height }));
    if (note != null) {
      svg.appendChild(svgEl("line", { class: "note", x1: 0, x2: width, y1: y(note), y2: y(note) }));
    }
    if (history.length > 1) {
      const d = history.map((point, i) => `${i ? "L" : "M"}${x(days[i]).toFixed(1)},${y(point[1]).toFixed(1)}`).join(" ");
      svg.appendChild(svgEl("path", { class: "line", d }));
    }
    if (history.length) {
      const i = history.length - 1;
      svg.appendChild(svgEl("circle", { class: "dot", cx: x(days[i]), cy: y(history[i][1]), r: 3 }));
    }
    const label = history.length
      ? `Price from ${money(history[0][1])} on ${shortDate(history[0][0])} to ${money(history[history.length - 1][1])} on ${shortDate(history[history.length - 1][0])}`
      : "No store prices yet";
    svg.setAttribute("aria-label", label);
    return svg;
  }

  function card(item) {
    const li = el("li", "price-card");
    const h2 = el("h2");
    const a = el("a", null, item.title);
    a.href = /^https:\/\//.test(item.link) ? item.link : "#";
    a.rel = "noopener";
    a.target = "_blank";
    h2.appendChild(a);
    li.appendChild(h2);
    li.appendChild(el("p", "price-store", item.store));

    const now = el("p", "price-now", item.current != null ? money(item.current) : item.note_price || "No price");
    if (item.drop_pct > 0) now.appendChild(el("span", "price-off", `${Math.round(item.drop_pct)}% below usual`));
    li.appendChild(now);

    const svg = chart(item.history || [], noteAmount(item.note_price));
    if (svg) li.appendChild(svg);

    const meta = el("p", "price-meta");
    const bits = [];
    if (item.usual != null) bits.push(`Usual ${money(item.usual)}`);
    if (item.lowest != null) bits.push(`Low ${money(item.lowest)}`);
    if (item.note_price) bits.push(`Note ${item.note_price}`);
    if (item.history && item.history.length) bits.push(`${item.history.length} ${item.history.length === 1 ? "day" : "days"}`);
    else bits.push("Store blocks price checks");
    bits.forEach((bit) => meta.appendChild(el("span", null, bit)));
    li.appendChild(meta);
    return li;
  }

  fetch("../api.php?price_report=1", { cache: "no-store", credentials: "same-origin" })
    .then((response) => response.json())
    .then((report) => {
      if (!report.ok || !Array.isArray(report.items)) throw new Error("bad report");
      const items = report.items.slice().sort((a, b) => b.drop_pct - a.drop_pct || a.title.localeCompare(b.title));
      items.forEach((item) => list.appendChild(card(item)));
      const tracked = items.filter((item) => item.history && item.history.length).length;
      status.textContent = `${tracked} of ${items.length} items tracked. ${report.sales.length} on sale (${report.threshold_pct}% or more below usual).`;
    })
    .catch(() => {
      status.textContent = "Couldn't load prices. Try again in a minute.";
    });
})();
