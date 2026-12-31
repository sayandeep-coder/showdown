/*
 * charts.js: the few kinds of chart the dashboard needs. Each one is drawn again when its width changes.
 */
import { $, clamp, COLOURS, el, svg } from "./page.js";

const GRID = "#dbe3e3", WORDS = "#47565b", TAR = COLOURS.tar;
const words = (x, y, text, attrs = {}) => svg("text", { x, y, fill: WORDS, "font-size": 14, ...attrs }, text);

/** Shows a small box with a few lines beside a place on the screen. */
function showTip(x, y, lines) {
  const box = $("tip");
  box.replaceChildren(...lines.map((text, i) => el(i ? "span" : "b", { textContent: text })));
  box.hidden = false;
  box.style.left = `${clamp(x + 14, 6, innerWidth - box.offsetWidth - 6)}px`;
  box.style.top = `${clamp(y - box.offsetHeight - 12, 6, innerHeight - box.offsetHeight - 6)}px`;
}
/** The box appears while the pointer is on this part of a chart. */
function tip(node, lines) {
  for (const kind of ["pointermove", "pointerdown"]) node.addEventListener(kind, (e) => showTip(e.clientX, e.clientY, lines));
  node.addEventListener("pointerleave", hideTip);
  return node;
}
export const hideTip = () => { $("tip").hidden = true; };

/** Draws into the box now and whenever its width changes. Calling it again replaces the chart. */
const drawers = new Map();
const watcher = new ResizeObserver((entries) => entries.forEach(({ target }) => paint(target)));
function paint(host) {
  const width = Math.floor(host.clientWidth), now = drawers.get(host);
  if (!width || !now || (now.width === width && now.done)) return;
  Object.assign(now, { width, done: true });
  host.replaceChildren(now.draw(width));
}
export function chart(host, draw) {
  drawers.set(host, { draw, width: 0, done: false });
  watcher.observe(host);
  paint(host);
}

/** A bar with a round end. Bars of our method are yellow with a dark edge, so they stand out on white. */
function bar(x, y, w, h, fill, flat = "bottom") {
  const r = Math.min(4, w / 2, h);
  const d = flat === "bottom" ? `M${x} ${y + h}V${y + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y + h}z` : `M${x} ${y}h${w - r}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}h${r - w}z`;
  return svg("path", { d, fill, stroke: fill === COLOURS.ours ? TAR : null, "stroke-width": fill === COLOURS.ours ? 1.5 : null });
}

/**
 * Upright bars. groups: [{ label, strong, bars: [{ value, colour, name }] }]
 * show(value) makes the label. every: write only each n-th label below.
 */
export function columns(host, { groups, max, show, name, height = 250, every = 1, label = () => true, steps = false }) {
  chart(host, (width) => {
    const step = width / groups.length, many = groups[0].bars.length, size = (text) => text.length * 7.4;      // size: about how wide a label is
    const twoLines = groups.some((g, i) => i % every === 0 && size(g.label) > step * every - 6);
    const top = 26, foot = twoLines ? 46 : 30, h = height - top - foot;
    const w = Math.min(steps ? 88 : 46, (step * (many > 1 ? 0.62 : 0.74)) / many), gap = many > 1 ? 3 : 0;
    const parts = [svg("path", { d: `M0 ${top + h + 0.5}H${width}`, stroke: "#94a3a7" })];
    groups.forEach((group, i) => {
      const middle = (i + 0.5) * step, left = middle - (many * w + (many - 1) * gap) / 2;
      const node = svg("g", {}, svg("rect", { x: i * step, y: 0, width: step, height, fill: "transparent" }));
      group.bars.forEach(({ value, colour }, j) => {
        const tall = Math.max(1, (value / max) * h), x = left + j * (w + gap);
        node.append(bar(x, top + h - tall, w, tall, colour));
        if (steps && i) {                                                 // how far this step goes up or down
          const last = groups[i - 1].bars[j].value, by = Math.round(value) - Math.round(last), level = top + h - (last / max) * h;
          node.append(svg("path", { d: `M${x - step + w} ${level}H${x + w}`, stroke: TAR, "stroke-width": 1.5, "stroke-dasharray": "4 4" }));
          if (tall > 34) node.append(words(x + w / 2, top + h - 13, `${by > 0 ? "+" : by < 0 ? "–" : ""}${Math.abs(by)}`, { "text-anchor": "middle", fill: TAR, "font-weight": 600, "font-size": 16 }));
        }
        if (label(group, i)) node.append(words(x + w / 2, top + h - tall - 7, show(value), { "text-anchor": "middle", fill: TAR, "font-weight": 700, "font-size": many > 1 && w < 34 ? 14 : 16 }));
      });
      const cut = twoLines ? group.label.lastIndexOf(" ") : -1, below = cut < 0 ? [group.label] : [group.label.slice(0, cut), group.label.slice(cut + 1)];
      if (i % every === 0) below.forEach((text, n) => node.append(words(Math.max(middle, size(text) / 2), top + h + 21 + n * 16, text, { "text-anchor": "middle", "font-weight": group.strong ? 700 : 500, fill: group.strong ? TAR : WORDS })));
      parts.push(tip(node, [group.title ?? group.label, ...group.bars.map((b) => (b.name ? `${b.name}: ${show(b.value)}` : show(b.value)))]));
    });
    return svg("svg", { width, height, role: "img", "aria-label": name }, ...parts);
  });
}

/**
 * From one value to another on a line from 0 to max. rows: [{ label, strong, from, to }]
 * The grey dot is without our engine, the yellow one is with it.
 */
export function moves(host, { rows: list, max, show, names, name }) {
  chart(host, (width) => {
    const narrow = width < 460, side = narrow ? 0 : 172, step = narrow ? 68 : 56, left = side + 46, room = width - left - 66;
    return svg("svg", { width, height: step * list.length, role: "img", "aria-label": name }, ...list.map(({ label, strong, from, to }, i) => {
      const y = (i + 0.5) * step + (narrow ? 12 : 0), [a, b] = [from, to].map((v) => left + (v / max) * room), ahead = b >= a ? 1 : -1;
      const value = (x, v, way, weight) => words(x + way * 15, y + 5.5, show(v), { "text-anchor": way > 0 ? "start" : "end", fill: weight > 600 ? TAR : WORDS, "font-weight": weight, "font-size": 17, class: "halo" });
      return tip(svg("g", {}, svg("rect", { x: 0, y: i * step, width, height: step, fill: "transparent" }),
        words(0, narrow ? y - 22 : y + 5, label, { fill: TAR, "font-size": 16, "font-weight": strong ? 700 : 500 }),
        svg("path", { d: `M${left} ${y}H${left + room}`, stroke: GRID, "stroke-width": 2 }),
        svg("path", { d: `M${a} ${y}H${b}`, stroke: TAR, "stroke-width": 11, "stroke-linecap": "round" }), svg("path", { d: `M${a} ${y}H${b}`, stroke: COLOURS.ours, "stroke-width": 8, "stroke-linecap": "round" }),
        svg("circle", { cx: a, cy: y, r: 8, fill: COLOURS.without, stroke: "#fff", "stroke-width": 2 }), svg("circle", { cx: b, cy: y, r: 10, fill: COLOURS.ours, stroke: TAR, "stroke-width": 2 }),
        value(a, from, -ahead, 600), value(b, to, ahead, 800)), [label, `${names[0]}: ${show(from)}`, `${names[1]}: ${show(to)}`]);
    }));
  });
}

/** Bars that lie down, one for each method, with parts of different colours. rows: [{ label, strong, parts: [{ name, value, colour }] }] */
export function stacks(host, { rows: list, max, show, name }) {
  chart(host, (width) => {
    const narrow = width < 460, left = narrow ? 0 : 138, step = narrow ? 58 : 44, room = width - left - 58;
    return svg("svg", { width, height: step * list.length, role: "img", "aria-label": name }, ...list.map(({ label, strong, parts }, i) => {
      const y = i * step + (narrow ? 26 : 9), sum = parts.reduce((n, p) => n + p.value, 0);
      let x = left;
      const bars = parts.filter((p) => p.value > 0.05).map((p) => { const w = (p.value / max) * room, node = svg("rect", { x, y, width: Math.max(1.5, w - 2), height: 24, fill: p.colour }); x += w; return node; });
      return tip(svg("g", {}, svg("rect", { x: 0, y: i * step, width, height: step, fill: "transparent" }),
        words(0, narrow ? y - 7 : y + 18, label, { fill: TAR, "font-size": 16, "font-weight": strong ? 700 : 500 }), ...bars,
        words(x + 8, y + 18, show(sum), { fill: TAR, "font-size": 17, "font-weight": 700 })), [`${label}: ${show(sum)}`, ...parts.map((p) => `${p.name}: ${p.value.toFixed(1)}%`)]);
    }));
  });
}

/** One small hexagon for each evening. rows: [{ label, note, cells: [{ kind, lines }] }] */
export function evenings(host, { rows: list, name }) {
  chart(host, (width) => {
    const down = 2, across = list[0].cells.length / down, wide = width / (across + 0.5), r = wide / Math.sqrt(3), step = 21 + (1.5 * (down - 1) + 2) * r + 13;
    return svg("svg", { width, height: step * list.length, role: "img", "aria-label": name, class: "evenings" }, ...list.flatMap(({ label, note, cells }, i) => {
      const top = i * step;
      return [words(0, top + 14, label, { fill: TAR, "font-size": 15, "font-weight": 500 }), words(width, top + 14, note, { fill: TAR, "font-size": 15, "font-weight": 700, "text-anchor": "end" }),
        ...cells.map(({ kind, lines }, j) => {
          const row = Math.floor(j / across), x = wide * ((j % across) + 0.5 + row / 2), y = top + 21 + r + row * 1.5 * r, s = r * 0.9;
          return tip(svg("path", { d: `M${[0, 1, 2, 3, 4, 5].map((k) => { const t = ((60 * k - 30) * Math.PI) / 180; return `${(x + s * Math.cos(t)).toFixed(1)} ${(y + s * Math.sin(t)).toFixed(1)}`; }).join("L")}z`, class: kind }), lines);
        })];
    }));
  });
}

/** 100 hexagons, filled from left to right: first the orders on time without our engine, then the ones it adds. */
export function honeycomb(host, { before, after, name, across = 0 }) {
  const kind = (i) => (i < Math.min(before, after) ? "was" : i < after ? "more" : i < before ? "less" : "rest");
  const draw = (width) => {
    const wideRow = across || (width > 460 ? 20 : 10), down = 100 / wideRow, r = width / ((wideRow + 0.5) * Math.sqrt(3)), wide = Math.sqrt(3) * r, height = Math.ceil((1.5 * (down - 1) + 2) * r) + 2;
    const cells = Array.from({ length: 100 }, (_, i) => {
      const column = Math.floor(i / down), row = i % down, x = wide * (column + 0.5 + (row % 2) / 2), y = height - 1 - r - row * 1.5 * r, s = r * 0.88;
      return svg("path", { d: `M${[0, 1, 2, 3, 4, 5].map((k) => { const t = ((60 * k - 30) * Math.PI) / 180; return `${(x + s * Math.cos(t)).toFixed(1)} ${(y + s * Math.sin(t)).toFixed(1)}`; }).join("L")}z`, class: kind(i), style: `--i:${i}` });
    });
    return svg("svg", { width, height, role: "img", "aria-label": name, class: "comb" }, ...cells);
  };
  const old = host.querySelector(".comb");
  if (!old) return chart(host, draw);
  drawers.get(host).draw = draw;                     // the next change of width uses the new numbers
  old.setAttribute("aria-label", name);
  old.querySelectorAll("path").forEach((cell, i) => cell.setAttribute("class", kind(i)));
}

/** Two lines over time, with a ruler that follows the pointer. lines: [{ name, colour, values }], one value a minute. */
export function overTime(host, { lines, time, band, name, height = 300 }) {
  chart(host, (width) => {
    const left = 34, right = 14, top = 30, foot = 30, w = width - left - right, h = height - top - foot, count = lines[0].values.length;
    const peak = Math.max(...lines.flatMap((l) => l.values)), every = peak > 80 ? 40 : 20, max = Math.ceil(peak / every) * every;
    const x = (i) => left + (i / (count - 1)) * w, y = (v) => top + h - (v / max) * h;
    const parts = [svg("rect", { x: x(band.from), y: top, width: x(band.to) - x(band.from), height: h, fill: "#f3f6f6" }), words(x(band.from) + 8, top + 18, band.label)];
    for (let v = 0; v <= max; v += every) parts.push(svg("path", { d: `M${left} ${y(v) + 0.5}H${left + w}`, stroke: v ? GRID : "#94a3a7" }), words(left - 8, y(v) + 5, v, { "text-anchor": "end" }));
    const gap = width < 480 ? 20 : 10;
    for (let i = 0; i < count; i += gap) parts.push(words(x(i), height - 8, time(i), { "text-anchor": i ? (i > count - 4 ? "end" : "middle") : "start" }));
    for (const { values, colour } of lines) parts.push(svg("path", { d: `M${x(0)} ${y(0)}${values.map((v, i) => `L${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("")}V${y(0)}z`, fill: colour, opacity: colour === COLOURS.ours ? 0.42 : 0.22 }));
    for (const { values, colour, name: who } of lines) {
      const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
      if (colour === COLOURS.ours) parts.push(svg("path", { d, fill: "none", stroke: TAR, "stroke-width": 6, "stroke-linejoin": "round", "stroke-linecap": "round" }));
      parts.push(svg("path", { d, fill: "none", stroke: colour, "stroke-width": 3, "stroke-linejoin": "round", "stroke-linecap": "round" }));
      const at = values.indexOf(Math.max(...values));
      parts.push(words(clamp(x(at), left + 60, left + w - 60), y(values[at]) - 11, width < 480 ? values[at] : `${who}: ${values[at]}`, { "text-anchor": "middle", fill: TAR, "font-weight": 700, "font-size": 15, class: "halo" }));
    }
    const ruler = svg("g", { visibility: "hidden" }, svg("path", { d: `M0 ${top}V${top + h}`, stroke: TAR, "stroke-width": 1.5 }), ...lines.map((l) => svg("circle", { r: 5.5, fill: l.colour, stroke: TAR, "stroke-width": 2 })));
    const plot = svg("rect", { x: left, y: 0, width: w, height, fill: "transparent" });
    const chartNode = svg("svg", { width, height, role: "img", "aria-label": name }, ...parts, ruler, plot);
    const move = (e) => {
      const i = clamp(Math.round(((e.clientX - chartNode.getBoundingClientRect().left - left) / w) * (count - 1)), 0, count - 1);
      ruler.setAttribute("visibility", "visible");
      ruler.setAttribute("transform", `translate(${x(i)} 0)`);
      lines.forEach((l, j) => ruler.children[j + 1].setAttribute("cy", y(l.values[i])));
      showTip(e.clientX, e.clientY, [time(i), ...lines.map((l) => `${l.name}: ${l.values[i]}`)]);
    };
    plot.addEventListener("pointermove", move);
    plot.addEventListener("pointerdown", move);
    plot.addEventListener("pointerleave", () => { ruler.setAttribute("visibility", "hidden"); hideTip(); });
    return chartNode;
  });
}
