/*
 * paper.js: the city as a paper model. Each floor of a tower is one order that waits in that area.
 *
 * The streets are drawn once, seen from straight above, and then laid on the table for every frame.
 * The towers stand on them and are drawn from the back to the front.
 */
import { drawCity } from "./city.js";
import { distance } from "./engine.js";
import { MINUTES, playEvening, STEPS } from "./evening.js";
import { city, hexes } from "./live.js";
import { $, clamp, COLOURS, DATA, setText } from "./page.js";

const TILT = 0.58, FLOOR = 0.105, SLAB = 0.17, DETAIL = 150;       // how flat we look, one floor and the slab in km, pixels per km of the ground
const TAR = COLOURS.tar, TOWER = { top: "#4f8fa6", left: "#0e5575", right: "#093b52", line: "rgba(255,255,255,.34)" };
const SECONDS = 20, HOLD = 1;                            // how long the evening plays, and how long its end stays
const { stores } = DATA.web;

const middles = hexes.shapes.map((ring) => [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length]);
const owner = middles.map(([x, y]) => stores.reduce((best, s, i) => (distance(s, { x, y }) < distance(stores[best], { x, y }) ? i : best), 0));
const busy = stores.findIndex((s) => s.name === DATA.benchmark.surgeStore);
const shownStores = stores.map((s) => distance(s, stores[busy]) < 4.6), shown = hexes.shapes.map((_, h) => shownStores[owner[h]]);
const edges = hexes.edges.map(({ a, b, beside }) => ({ a, b, beside: beside.filter((h) => shown[h]) })).filter((e) => e.beside.length);
const corners = hexes.shapes.filter((_, h) => shown[h]).flat();
const box = { x0: Math.min(...corners.map((p) => p[0])), x1: Math.max(...corners.map((p) => p[0])), y0: Math.min(...corners.map((p) => p[1])), y1: Math.max(...corners.map((p) => p[1])) };
const centre = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];

/** The ground from above: white paper, real streets and water, thin lines around areas, thick ones around stores. */
function drawGround() {
  const sheet = document.createElement("canvas"), pad = 0.1;
  sheet.width = Math.ceil((box.x1 - box.x0 + 2 * pad) * DETAIL);
  sheet.height = Math.ceil((box.y1 - box.y0 + 2 * pad) * DETAIL);
  const c = sheet.getContext("2d");
  c.setTransform(DETAIL, 0, 0, -DETAIL, (pad - box.x0) * DETAIL, (pad + box.y1) * DETAIL);
  c.save();
  c.beginPath();
  hexes.shapes.forEach((ring, h) => { if (shown[h]) { ring.forEach((p, i) => c[i ? "lineTo" : "moveTo"](...p)); c.closePath(); } });
  c.fillStyle = "#fff";
  c.fill();
  c.clip();
  drawCity(c, city, DETAIL, "paper");
  c.restore();
  c.lineCap = c.lineJoin = "round";
  const stroke = (list, width, style) => { c.beginPath(); for (const { a, b } of list) { c.moveTo(...a); c.lineTo(...b); } c.lineWidth = width; c.strokeStyle = style; c.stroke(); };
  stroke(edges, 0.014, "#8fa0a5");
  stroke(edges.filter((e) => e.beside.length === 1 || owner[e.beside[0]] !== owner[e.beside[1]]), 0.055, TAR);
  return { sheet, x: box.x0 - pad, y: box.y1 + pad };
}

/** Makes one paper city. draw(...) puts it on the canvas around (left, top) with the given kilometre size. */
function paperCity(ground) {
  const height = new Float32Array(hexes.shapes.length);
  return {
    height,
    grow(areas, step, dt) {
      const size = height.length, k = dt === null ? 1 : 1 - Math.exp(-11 * dt);
      for (let h = 0; h < size; h++) height[h] += (areas[step * size + h] - height[h]) * k;
    },
    draw(c, dpr, left, top, scale, angle) {
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const flat = ([x, y]) => { const dx = x - centre[0], dy = y - centre[1]; return [cos * dx + sin * dy, sin * dx - cos * dy]; };
      const put = ([a, b], z = 0) => [left + a * scale, top + b * scale * TILT - z * scale];
      const lay = (z) => c.setTransform(dpr * cos * scale, dpr * sin * scale * TILT, dpr * sin * scale, -dpr * cos * scale * TILT, dpr * left, dpr * (top - z * scale));
      const plain = () => c.setTransform(dpr, 0, 0, dpr, 0, 0);
      const face = (points, fill) => { c.beginPath(); points.forEach((p, i) => c[i ? "lineTo" : "moveTo"](...p)); c.closePath(); c.fillStyle = fill; c.fill(); };

      // the thick edge of the slab, and the darker table under it
      const outside = edges.filter((e) => e.beside.length === 1).map((e) => ({ a: flat(e.a), b: flat(e.b), inside: flat(middles[e.beside[0]]) }));
      plain();
      for (const { a, b } of outside) face([put(a, -SLAB), put(b, -SLAB), put([b[0] + 0.35, b[1] + 0.42], -SLAB), put([a[0] + 0.35, a[1] + 0.42], -SLAB)], "#d89d00");
      for (const { a, b, inside } of outside) if ((a[1] + b[1]) / 2 > inside[1]) { c.beginPath(); face([put(a), put(b), put(b, -SLAB), put(a, -SLAB)], TAR); }

      lay(0);
      c.imageSmoothingQuality = "high";
      c.translate(ground.x - centre[0], ground.y - centre[1]);
      c.scale(1 / DETAIL, -1 / DETAIL);
      c.drawImage(ground.sheet, 0, 0);
      plain();

      const things = [];
      hexes.shapes.forEach((ring, h) => { if (shown[h] && height[h] > 0.03) things.push({ depth: flat(middles[h])[1], ring, h }); });
      stores.forEach((s, i) => { if (shownStores[i]) things.push({ depth: flat([s.x, s.y])[1] + 0.02, store: i }); });
      things.sort((p, q) => p.depth - q.depth);
      c.lineJoin = "round";
      for (const { ring, h, store } of things) {
        if (store !== undefined) { shop(c, face, put, flat([stores[store].x, stores[store].y]), scale, store === busy); continue; }
        const mid = middles[h], points = ring.map(([x, y]) => flat([mid[0] + (x - mid[0]) * 0.74, mid[1] + (y - mid[1]) * 0.74])), m = flat(mid), z = height[h] * FLOOR;
        points.forEach((p, i) => {
          const q = points[(i + 1) % points.length], nx = (p[0] + q[0]) / 2 - m[0], ny = (p[1] + q[1]) / 2 - m[1];
          if (ny <= 0.001) return;                                     // this side faces away from us
          face([put(p), put(q), put(q, z), put(p, z)], nx < -0.05 ? TOWER.left : nx > 0.22 ? "#062b3d" : TOWER.right);
          c.beginPath();
          for (let floor = 1; floor < height[h] - 0.02; floor++) { c.moveTo(...put(p, floor * FLOOR)); c.lineTo(...put(q, floor * FLOOR)); }
          c.strokeStyle = TOWER.line; c.lineWidth = 1; c.stroke();
        });
        face(points.map((p) => put(p, z)), TOWER.top);
        c.strokeStyle = TAR; c.lineWidth = 1.4; c.stroke();
      }
      // names: the busy store on a pole above its towers, the others beside their shop
      const peak = height.reduce((most, z, h) => (owner[h] === busy ? Math.max(most, z) : most), 0) * FLOOR + 0.62;
      stores.forEach((s, i) => {
        if (!shownStores[i] || (scale < 40 && i !== busy)) return;
        const spot = flat([s.x, s.y]), name = s.name.replace(/ \((\w)\w+\)/, " $1"), main = i === busy, size = main ? 15 : 13;
        c.font = `${main ? 700 : 600} ${size}px "Anek Latin"`;
        const w = c.measureText(name).width + (main ? 18 : 12), h = size + (main ? 9 : 6);
        let [x, y] = put(spot, main ? peak : 0.12);
        if (main) { c.beginPath(); c.moveTo(...put(spot)); c.lineTo(x, y); c.strokeStyle = TAR; c.lineWidth = 2.5; c.stroke(); x -= w / 2; y -= h; } else { x = Math.min(x + scale * 0.33, c.canvas.width / dpr - w - 3); y -= h / 2; }
        c.beginPath(); c.roundRect(x, y, w, h, 3); c.fillStyle = main ? TAR : "#fff"; c.fill(); c.strokeStyle = TAR; c.lineWidth = 1.2; c.stroke();
        c.fillStyle = main ? "#fff" : TAR; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(name, x + w / 2, y + h / 2 + 1.5);
      });
    },
  };
}

/** A small shop: white walls and a yellow roof. */
function shop(c, face, put, [a, b], scale, chosen) {
  const r = 0.19, z = 0.3, at = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, y]) => [a + (x - y) * 0.75, b + (x + y) * 0.75]);
  const [, right, front, left] = at;
  face([put(left), put(front), put(front, z), put(left, z)], "#fff"); c.strokeStyle = TAR; c.lineWidth = 1.5; c.stroke();
  face([put(front), put(right), put(right, z), put(front, z)], "#cbd6d8"); c.stroke();
  face(at.map((p) => put(p, z)), chosen ? TAR : COLOURS.ours); c.stroke();
}

export function startCity() {
  const canvas = $("city"), c = canvas.getContext("2d"), hero = canvas.closest(".hero"), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ground = drawGround(), models = [paperCity(ground), paperCity(ground)], view = { w: 0, h: 0, dpr: 1, turn: 0 };
  let evening = playEvening({ surge: 20, rain: false }), step = still ? Math.round((26 / MINUTES) * STEPS) : 0, visible = false, last = 0, hold = 0, settle = 0;

  const places = () => {
    const from = $("count-0").getBoundingClientRect().left - canvas.getBoundingClientRect().left, each = (view.w - from) / 2;      // the models stand under their numbers
    return { scale: Math.min(each / 7.4, view.h / 5.7), left: [from + each * 0.48, from + each * 1.48], top: view.h * 0.64 };
  };
  const draw = () => {
    const { scale, left, top } = places(), angle = ((58 + view.turn + 7 * (1 - Math.cos((2 * Math.PI * step) / STEPS))) * Math.PI) / 180;      // sways once each evening
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    models.forEach((model, i) => model.draw(c, view.dpr, left[i], top, scale, angle));
  };
  const show = () => {
    const now = Math.round(step);
    const count = evening.areas.map((areas) => shown.reduce((sum, on, h) => (on ? sum + areas[now * shown.length + h] : sum), 0));      // the floors on the table
    count.forEach((n, i) => setText($(`count-${i}`), n));
  };
  const frame = (time) => {
    if (!visible) return;
    const dt = clamp((time - last) / 1000, 0, 0.1);
    last = time;
    if (!still) {                                            // without animations it stands still at the height of the surge
      if (step < STEPS) step = Math.min(STEPS, step + (dt / SECONDS) * STEPS);
      else if ((hold += dt) > HOLD) { hold = 0; step = 0; }
    }
    if (!still || settle > 0) {
      settle -= dt;
      models.forEach((model, i) => model.grow(evening.areas[i], Math.round(step), still ? null : dt));
      draw();
      show();
    }
    requestAnimationFrame(frame);
  };
  const wake = () => { settle = 1; };

  let grip = null;
  canvas.addEventListener("pointerdown", (e) => { grip = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => { if (grip === null) return; view.turn += (e.clientX - grip) * 0.35; grip = e.clientX; wake(); });
  for (const kind of ["pointerup", "pointercancel"]) canvas.addEventListener(kind, () => { grip = null; });

  new ResizeObserver(() => {
    view.w = canvas.clientWidth; view.h = canvas.clientHeight; view.dpr = Math.min(2, devicePixelRatio || 1);
    if (!view.w) return;
    canvas.width = Math.round(view.w * view.dpr); canvas.height = Math.round(view.h * view.dpr);
    draw(); wake();
  }).observe(canvas.parentElement);
  new IntersectionObserver(([entry]) => {
    const before = visible;
    visible = entry.isIntersecting;
    if (visible && !before) { last = performance.now(); requestAnimationFrame(frame); }
  }).observe(hero);

  /** Another size of surge or another weather: the same models play that evening. */
  return (chosen) => { evening = playEvening(chosen); wake(); };
}
