/*
 * app.js: the page. It draws what the engine did and passes the judge's clicks to it.
 * No dispatch decision is made here, and no result is written here by hand: every number comes
 * from the running simulation, web_data.json or benchmark.json.
 */
import {
  applyEvent, clockText, copyForPlan, countWaiting, createWorld, distance, METHODS, normalPerHour, PLANS,
  replaySide, rideMin, scorePlan, scoreSide, SETTINGS, stepWorld, surgeLevel, surgeRunning, waitingAt,
} from "./engine.js";

const $ = (id) => document.getElementById(id);
const data = JSON.parse($("web-data").textContent);
const benchmark = JSON.parse($("benchmark-data").textContent);
const { stores, products } = data;
const CHEMBUR = stores.findIndex((s) => s.name === "Chembur");
const TODAY = 0, OURS = 1;

const COLOUR = { tar: "#1c2a30", soft: "#4a5a61", taxi: "#e5a000", pavement: "#f1f4f3", rule: "#a9b6b9", brake: "#b3261e", white: "#ffffff" };
const FLOOD = ["#d3e6ec", "#9cc6d4", "#5b9db5", "#256f8e", "#0b4560"];
const FLOOD_FROM = [1, 2, 4, 7, 11];
const METHOD_FILL = [COLOUR.tar, COLOUR.taxi];
const calmMotion = matchMedia("(prefers-reduced-motion: reduce)");

// ===================================================================== small helpers

function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === "onclick") node.addEventListener("click", value);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== null && value !== false) node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

/** Only touches the page when the text really changed, so nothing flickers or re-reads itself. */
function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

const whole = (x) => (x === null || x === undefined ? "–" : String(Math.round(x)));
const one = (x) => (x === null || x === undefined ? "–" : x.toFixed(1));
const percent = (x) => (x === null || x === undefined ? "–" : `${Math.round(100 * x)}%`);
const minutes = (x) => `${Math.round(x)} min`;
const count = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const isAre = (n) => (n === 1 ? "is" : "are");
const listOf = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const orderName = (id) => `#${id + 1}`;
const table = (head, rows) => el("table", {}, el("thead", {}, el("tr", {}, head.map((h) => el("th", { scope: "col" }, h)))), el("tbody", {}, rows));

// ===================================================================== 1. the live evening

const STEP = SETTINGS.stepMin;
const LAST_TICK = Math.round((SETTINGS.endClock - SETTINGS.startClock) / STEP);
const FIRST_SURGE = { at: 6, store: CHEMBUR, size: 20 };     // hits by itself, a few seconds after opening

let seed = 1;
let world, surgeWaiting, selected, automatic, planTest = null;
let playing = true, speed = 2, owed = 0;
let before = [];                      // rider positions one step ago, to draw smooth movement between steps

function startEvening() {
  const method = $("method").value;
  world = createWorld(data, { seed, methods: [method, "engine"], plan: "full" });
  surgeWaiting = true;
  selected = null;
  automatic = { at: -99, target: null };
  planTest = null;
  owed = 0;
  $("rain").setAttribute("aria-pressed", "false");
  rememberPositions();
  setPlaying(true);
  showPlans();
  showCloseButton();
  refresh(true);
}

function rememberPositions() { before = world.sides.map((side) => side.riders.map((r) => [r.x, r.y])); }

const ended = () => world.tick >= LAST_TICK;

function advance(realSeconds) {
  if (!playing || ended()) return;
  owed += realSeconds * speed;
  while (owed >= STEP && !ended()) {
    rememberPositions();
    if (surgeWaiting && world.now >= FIRST_SURGE.at - 1e-9) {
      surgeWaiting = false;
      applyEvent(world, { type: "surge", store: FIRST_SURGE.store, size: FIRST_SURGE.size });
    }
    stepWorld(world);
    owed -= STEP;
  }
  if (ended()) setPlaying(false);
}

function setPlaying(on) {
  playing = on;
  setText($("play"), on ? "Pause" : "Play");
}

// ===================================================================== 2. maps

const canvases = [$("map-0"), $("map-1")].map((canvas, side) => ({ canvas, side, ctx: canvas.getContext("2d"), w: 0, h: 0, hits: [] }));
const gauge = { canvas: $("post"), ctx: $("post").getContext("2d"), w: 0, h: 0, top: 120 };

const bounds = (() => {
  const xs = data.hexagons.flatMap((h) => h.outline.map((p) => p[0])), ys = data.hexagons.flatMap((h) => h.outline.map((p) => p[1]));
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
})();

function fitCanvas(view) {
  const box = view.canvas.getBoundingClientRect(), ratio = Math.min(2, devicePixelRatio || 1);
  if (view.w === box.width && view.h === box.height && view.ratio === ratio) return;
  Object.assign(view, { w: box.width, h: box.height, ratio });
  view.canvas.width = Math.round(box.width * ratio);
  view.canvas.height = Math.round(box.height * ratio);
  view.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const pad = 8;
  view.scale = Math.min((view.w - 2 * pad) / (bounds.x1 - bounds.x0), (view.h - 2 * pad) / (bounds.y1 - bounds.y0));
  view.left = (view.w - view.scale * (bounds.x1 - bounds.x0)) / 2 - view.scale * bounds.x0;
  view.top = (view.h - view.scale * (bounds.y1 - bounds.y0)) / 2 + view.scale * bounds.y1;     // north is up
}

const toScreen = (view, x, y) => [view.left + x * view.scale, view.top - y * view.scale];
const SHORT = { "Ghatkopar West": "Ghatkopar W", "Ghatkopar East": "Ghatkopar E", "Bhandup West (South)": "Bhandup S", "Bhandup West (North)": "Bhandup N", "Mulund West": "Mulund", "Govandi-Deonar": "Govandi" };
const LABEL_LEFT = new Set(["Ghatkopar West", "Chembur", "Powai"]);

function drawMap(view, between) {
  fitCanvas(view);
  const { ctx, side: sideNo, scale } = view;
  const side = world.sides[sideNo];
  ctx.clearRect(0, 0, view.w, view.h);
  view.hits = [];
  view.notes = [];
  drawHexagons(view, side);
  if (world.rain) drawRain(view);
  const small = scale < 24;
  const waiting = [], riders = [];

  for (const id of side.open) {
    const order = side.orders[id];
    if (order.leftAt === null) waiting.push(order);
  }
  drawRoutes(view, side, between);
  for (const order of waiting) {
    const [x, y] = toScreen(view, order.x, order.y);
    const late = world.now - order.placedAt > SETTINGS.targetMin;
    drawOrder(ctx, x, y, late, small ? 2.1 : 2.9);
    view.hits.push({ type: "order", id: order.id, x, y, reach: 8 });
  }
  const parked = stores.map(() => 0);
  side.riders.forEach((rider, i) => {
    let x, y;
    if (rider.status === "idle") {
      // Riders in the store stand in rows under it, so spare riders can be counted at a glance.
      const n = parked[rider.at]++, gap = small ? 5.5 : 8.5;
      [x, y] = toScreen(view, stores[rider.at].x, stores[rider.at].y);
      x += (n % 4 - 1.5) * gap;
      y += (small ? 9 : 14) + Math.floor(n / 4) * gap;
    } else [x, y] = toScreen(view, ...positionOf(sideNo, i, between));
    riders.push({ rider, i, x, y });
  });
  stores.forEach((_, s) => drawStore(view, side, s, small));
  for (const { rider, i, x, y } of riders) {
    drawRider(ctx, x, y, sideNo, rider, small ? 2.5 : 3.6);
    view.hits.push({ type: "rider", id: i, x, y, reach: 9 });
  }
  drawSelection(view, side, riders);
}

function positionOf(sideNo, i, between) {
  const rider = world.sides[sideNo].riders[i], [x, y] = before[sideNo][i];
  return [x + (rider.x - x) * between, y + (rider.y - y) * between];
}

function drawHexagons(view, side) {
  const { ctx } = view;
  const counts = new Array(data.hexagons.length).fill(0);
  for (const id of side.open) if (side.orders[id].leftAt === null) counts[side.orders[id].hex]++;
  ctx.lineWidth = 1;
  data.hexagons.forEach((cell, i) => {
    ctx.beginPath();
    cell.outline.forEach(([x, y], k) => { const [a, b] = toScreen(view, x, y); if (k) ctx.lineTo(a, b); else ctx.moveTo(a, b); });
    ctx.closePath();
    const level = FLOOD_FROM.findLastIndex((from) => counts[i] >= from);
    ctx.fillStyle = level < 0 ? "#e6ebea" : FLOOD[level];
    ctx.fill();
    ctx.strokeStyle = COLOUR.pavement;
    ctx.stroke();
  });
}

const DROPS = Array.from({ length: 70 }, (_, i) => [(i * 0.6180339) % 1, (i * 0.7548776) % 1]);
function drawRain(view) {
  const { ctx, w, h } = view;
  const fall = calmMotion.matches ? 0 : world.now * 0.9 + owed * 0.9;
  ctx.strokeStyle = "rgba(28, 42, 48, .2)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const [a, b] of DROPS) {
    const y = ((b + fall) % 1) * (h + 30) - 15, x = a * w;
    ctx.moveTo(x, y);
    ctx.lineTo(x - 4, y + 13);
  }
  ctx.stroke();
}

function drawRoutes(view, side, between) {
  const { ctx } = view;
  ctx.strokeStyle = "rgba(28, 42, 48, .5)";
  ctx.lineWidth = 1;
  side.riders.forEach((rider, i) => {
    if (!rider.stops.length) return;
    ctx.beginPath();
    ctx.moveTo(...toScreen(view, ...positionOf(view.side, i, between)));
    for (const id of rider.stops) ctx.lineTo(...toScreen(view, side.orders[id].x, side.orders[id].y));
    ctx.stroke();
    ctx.fillStyle = COLOUR.tar;
    for (const id of rider.stops) {
      const [x, y] = toScreen(view, side.orders[id].x, side.orders[id].y);
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  });
}

function drawOrder(ctx, x, y, late, r) {
  ctx.beginPath();
  if (late) { const d = r * 1.65; ctx.moveTo(x, y - d); ctx.lineTo(x + d, y); ctx.lineTo(x, y + d); ctx.lineTo(x - d, y); ctx.closePath(); }
  else ctx.rect(x - r, y - r, 2 * r, 2 * r);
  ctx.fillStyle = late ? COLOUR.brake : COLOUR.white;
  ctx.strokeStyle = late ? COLOUR.white : COLOUR.tar;
  ctx.lineWidth = 1;
  ctx.fill();
  ctx.stroke();
}

function drawRider(ctx, x, y, sideNo, rider, r) {
  if (rider.status === "off") {
    ctx.strokeStyle = COLOUR.soft;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3);
    ctx.stroke();
    return;
  }
  const loaded = rider.stops.length > 0;
  ctx.beginPath();
  ctx.arc(x, y, loaded ? r + 1.4 : r, 0, 7);
  if (loaded) {
    ctx.fillStyle = METHOD_FILL[sideNo];
    ctx.strokeStyle = sideNo === TODAY ? COLOUR.white : COLOUR.tar;
    ctx.lineWidth = 1.4;
  } else {
    ctx.fillStyle = sideNo === TODAY ? COLOUR.white : "#fff3d1";
    ctx.strokeStyle = COLOUR.tar;
    ctx.lineWidth = 1.2;
  }
  ctx.fill();
  ctx.stroke();
}

function drawStore(view, side, s, small) {
  const { ctx } = view;
  const store = stores[s], [x, y] = toScreen(view, store.x, store.y);
  const r = small ? 4.5 : 6.5, closed = world.closed[s];
  const surging = surgeRunning(world.surges[s], world.now) && surgeLevel(world.surges[s], world.now) > 3;
  ctx.fillStyle = COLOUR.white;
  ctx.strokeStyle = COLOUR.tar;
  ctx.lineWidth = small ? 2 : 3;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  ctx.strokeRect(x - r, y - r, 2 * r, 2 * r);
  if (closed) {
    ctx.beginPath();
    ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r);
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  view.hits.push({ type: "store", id: s, x, y, reach: small ? 13 : 12, first: true });
  const inStore = waitingAt(side, s);
  if (small && !surging && !closed) return;

  const name = small ? SHORT[store.name] ?? store.name : store.name;
  const noRider = side.stores[s].ready.length > 0 && !side.riders.some((rider) => rider.status === "idle" && rider.at === s);
  const lines = closed ? [name, "closed"] : [name, inStore ? `${inStore} waiting` : null, noRider ? "no rider free" : null].filter(Boolean);
  const size = small ? 11 : 13, leading = size + 1;
  const font = (i) => `${i ? 400 : 600} ${size}px "Anek Latin", sans-serif`;
  const wide = Math.max(...lines.map((text, i) => { ctx.font = font(i); return ctx.measureText(text).width; }));
  if (small) return drawNote(view, lines, font, wide, leading, x, y - r, surging);
  // Western stores have their label in the empty margin, so it never covers the customers around them.
  const margin = Math.max(5, toScreen(view, bounds.x0, 0)[0] - wide + 26);
  let tx = LABEL_LEFT.has(store.name) ? Math.min(margin, x - r - 6 - wide) : x + r + 6;
  tx = Math.max(4, Math.min(view.w - wide - 4, tx));
  const ty = y - (lines.length > 1 ? 8 : -1);               // clear of the riders below
  ctx.fillStyle = surging ? COLOUR.tar : "rgba(241, 244, 243, .8)";
  ctx.fillRect(tx - 4, ty - size + 1, wide + 8, lines.length * leading + 2);
  ctx.fillStyle = surging ? COLOUR.white : COLOUR.tar;
  lines.forEach((text, i) => { ctx.font = font(i); ctx.fillText(text, tx, ty + i * leading); });
}

/** On a phone the label goes in the empty top left corner, with a line down to its store. */
function drawNote(view, lines, font, wide, leading, storeX, storeTop, surging) {
  const { ctx } = view, y0 = 3 + view.notes.reduce((sum, note) => sum + note.height + 4, 0), height = lines.length * leading + 5;
  view.notes.push({ height });
  ctx.strokeStyle = COLOUR.tar;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(10, y0 + height);
  ctx.lineTo(storeX, storeTop);
  ctx.stroke();
  ctx.fillStyle = surging ? COLOUR.tar : COLOUR.white;
  ctx.fillRect(3, y0, wide + 9, height);
  ctx.strokeRect(3, y0, wide + 9, height);
  ctx.fillStyle = surging ? COLOUR.white : COLOUR.tar;
  lines.forEach((text, i) => { ctx.font = font(i); ctx.fillText(text, 7, y0 + (i + 1) * leading - 1); });
}

function drawSelection(view, side, riders) {
  const target = currentTarget();
  if (!target || target.side !== view.side) return;
  let x, y, r = 11;
  if (target.type === "store") { [x, y] = toScreen(view, stores[target.id].x, stores[target.id].y); r = 14; }
  if (target.type === "rider") ({ x, y } = riders[target.id]);
  if (target.type === "order") [x, y] = toScreen(view, side.orders[target.id].x, side.orders[target.id].y);
  const { ctx } = view;
  for (const [width, colour] of [[4.5, COLOUR.white], [2, COLOUR.tar]]) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
    ctx.lineWidth = width;
    ctx.strokeStyle = colour;
    ctx.stroke();
  }
}

// ===================================================================== 3. the flood gauge

function floodColour(share) {
  const at = Math.min(0.999, Math.max(0, share)) * (FLOOD.length - 2) + 1, i = Math.floor(at), t = at - i;
  const channel = (k) => Math.round(parseInt(FLOOD[i].slice(k, k + 2), 16) * (1 - t) + parseInt(FLOOD[Math.min(i + 1, 4)].slice(k, k + 2), 16) * t);
  return `rgb(${channel(1)}, ${channel(3)}, ${channel(5)})`;
}

function drawGauge() {
  fitCanvas(gauge);
  const { ctx, w, h } = gauge;
  const levels = world.sides.map(countWaiting), peaks = world.sides.map((side) => side.peak);
  const highest = Math.max(...peaks.map((p) => p.count));
  gauge.top = [60, 120, 180, 240, 360, 480, 960].find((n) => n >= highest * 1.06) ?? highest * 1.1;
  const thin = w < 100, half = thin ? 16 : 25, middle = w / 2;
  const yOf = (n) => h - 1 - (n / gauge.top) * (h - 12);
  ctx.clearRect(0, 0, w, h);

  // The post: today's black on the left, our yellow on the right, with a mark every 10 orders.
  ctx.fillStyle = COLOUR.tar;
  ctx.fillRect(middle - half - 1.5, 0, 2 * half + 3, h);
  ctx.fillStyle = COLOUR.taxi;
  ctx.fillRect(middle, 1.5, half, h - 1.5);
  ctx.font = `700 ${thin ? 10 : 14}px "Anek Latin", sans-serif`;
  ctx.fontStretch = "condensed";
  ctx.textBaseline = "middle";
  const mark = gauge.top / 6;
  for (let n = 0; n < gauge.top; n += mark / 2) {
    const y = yOf(n), numbered = n > 0 && Math.round(n / (mark / 2)) % 2 === 0;
    [[COLOUR.white, -1], [COLOUR.tar, 1]].forEach(([colour, direction]) => {
      ctx.fillStyle = colour;
      const edge = middle + direction * half, length = numbered ? 5 : 9;
      if (!thin || !numbered) ctx.fillRect(direction < 0 ? edge : edge - length, y - 1, length, 2);
      if (!numbered) return;
      ctx.textAlign = "center";
      ctx.fillText(String(n), middle + direction * (thin ? 8 : 10.5), y + 1);
    });
  }

  levels.forEach((level, side) => {
    const x0 = side === TODAY ? 0 : middle, x1 = side === TODAY ? middle : w, y = yOf(level);
    const colour = floodColour(level / gauge.top);
    const wave = (x) => (calmMotion.matches ? 0 : Math.sin(x / 11 + (world.now + owed) * 2.4 + side) * Math.min(1.6, level / 6));
    if (level > 0) {
      const path = (from, to) => {
        ctx.beginPath();
        ctx.moveTo(from, h);
        for (let x = from; x <= to; x += 3) ctx.lineTo(x, y + wave(x));
        ctx.lineTo(to, y + wave(to));
        ctx.lineTo(to, h);
        ctx.closePath();
      };
      ctx.fillStyle = colour;
      path(side === TODAY ? x0 : middle + half + 1.5, side === TODAY ? middle - half - 1.5 : x1);
      ctx.fill();
      ctx.globalAlpha = 0.42;                       // the post still shows through the water
      path(side === TODAY ? middle - half - 1.5 : middle, side === TODAY ? middle : middle + half + 1.5);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    drawHighWater(side, peaks[side], level, x0, x1, yOf, thin, half);
  });
  ctx.textBaseline = "alphabetic";
}

/** Real flood posts keep a line at the worst level ever reached. So does this one. */
function drawHighWater(side, peak, level, x0, x1, yOf, thin, half) {
  if (peak.count < 8 || peak.count - level < 3) return;
  const { ctx } = gauge, y = yOf(peak.count), gapToPost = half + 2;
  const from = side === TODAY ? x0 : x0 + gapToPost, to = side === TODAY ? x1 - gapToPost : x1;
  ctx.strokeStyle = COLOUR.tar;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(from, y);
  ctx.lineTo(to, y);
  ctx.stroke();
  ctx.setLineDash([]);
  if (thin) return;
  ctx.fillStyle = COLOUR.tar;
  ctx.textAlign = "center";
  ctx.font = '600 13px "Anek Latin", sans-serif';
  const under = y + 34 < yOf(level) - 2;
  ctx.fillText(`Highest ${peak.count}`, (from + to) / 2, under ? y + 11 : y - 22);
  ctx.font = '400 13px "Anek Latin", sans-serif';
  ctx.fillText(`at ${clockText(peak.at)}`, (from + to) / 2, under ? y + 25 : y - 8);
}

// ===================================================================== 4. scores and the state sentence

const SCORE_ROWS = [
  { name: "Orders lost", get: (s) => s.lostTotal, show: whole, lower: true },
  { name: "Average, minutes", get: (s) => s.averageMin, show: one, lower: true },
  { name: "Slowest 10%, min", get: (s) => s.slowest10Min, show: whole, lower: true },
  { name: "Spoiled orders", get: (s) => s.spoiled, show: whole, lower: true },
  { name: "Idle riders now", get: (s) => s.idleRiders, show: whole, lower: true },
  { name: "Orders per trip", get: (s) => s.perTrip, show: one, lower: false },
];

function buildScores() {
  $("scores").replaceChildren(...SCORE_ROWS.map((row) => el("tr", {}, el("td"), el("th", { scope: "row" }, row.name), el("td"))));
}

function showScores() {
  const scores = world.sides.map((side) => scoreSide(world, side));
  scores.forEach((score, i) => {
    setText($(`share-${i}`), percent(score.onTimeShare));
    setText($(`waiting-${i}`), String(score.waiting));
  });
  [...$("scores").rows].forEach((row, r) => {
    const { get, show, lower } = SCORE_ROWS[r], values = scores.map(get);
    [0, 1].forEach((i) => {
      const cell = row.cells[i * 2];
      setText(cell, show(values[i]));
      const [mine, other] = [values[i], values[1 - i]];
      cell.classList.toggle("better", mine !== null && other !== null && show(mine) !== show(other) && (lower ? mine < other : mine > other));
    });
  });
  setText($("rule-0"), $("method").value === "nearest" ? "Nearest store, one order per rider, first come first served." : "Nearest store, up to 3 bags in arrival order.");
  setText($("plan-name"), planLabel(world.sides[OURS].plan.key));
  return scores;
}

const planLabel = (key) => ({ batching: "Batching only", borrow: "Batching, borrowed riders", full: "All parts on" })[key];

function stateSentence() {
  const parts = [];
  const waiting = world.sides.map(countWaiting);
  const running = stores.map((_, s) => s).filter((s) => surgeRunning(world.surges[s], world.now));
  const past = stores.map((_, s) => s).filter((s) => world.surges[s] && !running.includes(s));
  const closed = stores.filter((_, s) => world.closed[s]).map((s) => s.name);

  if (ended()) parts.push(["b", "The evening is over at 22:00."], " Restart to run the same orders again, or try new orders.");
  else if (!playing) parts.push(["b", planTest ? "Paused while you compare plans. " : "Paused. "]);
  if (!ended()) {
    for (const s of running) {
      const level = surgeLevel(world.surges[s], world.now), t = world.now - world.surges[s].start;
      const total = SETTINGS.surge.buildMin + SETTINGS.surge.holdMin + SETTINGS.surge.fadeMin;
      parts.push(["b", `Surge at ${stores[s].name}: `], `${Math.round(level)} times the normal orders, minute ${Math.floor(t) + 1} of ${total}. `);
    }
    if (!running.length && past.length) {
      const names = listOf(past.map((s) => stores[s].name));
      parts.push(["b", `The surge at ${names} is over. `], Math.max(...waiting) > 12
        ? `${count(waiting[0], "order")} still waiting on the left, ${waiting[1]} on the right. `
        : `At the worst moment ${world.sides[0].peak.count} orders were waiting on the left and ${world.sides[1].peak.count} on the right. `);
    }
    if (!running.length && !past.length) {
      const perHour = stores.reduce((sum, _, s) => sum + normalPerHour(world, s), 0);
      parts.push(["b", "Normal trading: "], `about ${Math.round(perHour)} orders an hour across ${stores.length} stores. `);
    }
    if (world.rain) {
      const off = world.sides[OURS].riders.filter((r) => r.stopsInRain).length;
      parts.push(["b", "Heavy rain: "], `rides take ${SETTINGS.rain.travelFactor} times as long and ${off} riders stop. `);
    }
    if (closed.length) parts.push(["b", `Closed: `], `${listOf(closed)}. `);
  }
  const text = parts.map((p) => (Array.isArray(p) ? p[1] : p)).join("");
  if ($("state").dataset.text === text) return;
  $("state").dataset.text = text;
  $("state").replaceChildren(...parts.map((p) => (Array.isArray(p) ? el("b", {}, p[1]) : p)));
}

// ===================================================================== 5. why did the engine do that?

/** What the panel explains: whatever was clicked, or the latest interesting decision until then. */
const currentTarget = () => selected ?? automatic.target;

function select(target) {
  selected = target;
  showWhy(true);
}

function findInteresting() {
  const side = world.sides[OURS];
  const recent = (at) => world.now - at < 4;
  const picks = [];
  side.riders.forEach((rider, i) => {
    if (rider.trip && rider.trip.orders.length > 1 && recent(rider.trip.leftAt)) picks.push({ type: "rider", id: i, rank: 2 + rider.trip.orders.length });
    if (rider.why?.type === "borrowed" && rider.status === "returning") picks.push({ type: "rider", id: i, rank: 6 });
  });
  for (const order of side.orders.slice(-25)) {
    if (["faster", "spare", "leastHarm"].includes(order.why?.factor) && recent(order.placedAt)) picks.push({ type: "order", id: order.id, rank: 3 });
  }
  if (!picks.length) return null;
  const last = automatic.target?.type;
  picks.sort((a, b) => (b.rank + (b.type !== last ? 3 : 0)) - (a.rank + (a.type !== last ? 3 : 0)));
  return { side: OURS, type: picks[0].type, id: picks[0].id };
}

let whyShown = "";
function showWhy(force = false) {
  if (!selected && world.now - automatic.at > 9 * Math.max(0.6, speed / 2) && playing) {
    const target = findInteresting();
    if (target) automatic = { at: world.now, target };
  }
  const target = currentTarget();
  let content;
  if (!target) content = [el("p", {}, "Click a store, rider or order on our map. You will see what the engine compared and why it chose what it did.")];
  else {
    const side = world.sides[target.side];
    content = { store: explainStore, rider: explainRider, order: explainOrder }[target.type](side, target.id, target.side);
    if (!selected) content.unshift(el("p", { class: "fact" }, "Latest decision"));
  }
  const box = $("why"), key = content.map((n) => n.outerHTML).join("");
  if (key === whyShown && !force) return;
  whyShown = key;
  box.replaceChildren(...content);
}

const itemText = (order) => listOf(order.items.map(([p, qty]) => `${products[p].name}${qty > 1 ? ` x${qty}` : ""}`));
const p = (...text) => el("p", {}, ...text);
const fact = (...text) => el("p", { class: "fact" }, ...text);

function orderState(order) {
  const age = world.now - order.placedAt, took = order.endedAt === null ? null : order.endedAt - order.placedAt;
  if (order.state === "delivered") return `Delivered in ${one(took)} minutes${took > SETTINGS.targetMin ? ", late" : ", on time"}${order.spoiled ? ", but cold items had spoiled" : ""}.`;
  if (order.state === "lost") {
    return { cancelled: `The customer cancelled after ${SETTINGS.cancelMin} minutes.`, stock: "Lost: out of stock.", turnedAway: "Turned away before payment.", closed: "Lost: no open store." }[order.lostTo];
  }
  const doing = { queued: "on the picking list", picking: "being picked", ready: "bagged, waiting for a rider", out: "on its way" }[order.state];
  return `Ordered ${Math.floor(age)} minutes ago, ${doing}.`;
}

function explainOrder(side, id, sideNo) {
  const order = side.orders[id], why = order.why;
  const out = [el("h3", {}, `Order ${orderName(id)} near ${stores[order.zone].name}, ${clockText(order.placedAt)}`), p(orderState(order)), fact(`${itemText(order)}.`)];
  if (sideNo === TODAY) {
    out.push(p(why.missing >= 0
      ? `${stores[why.store].name} is the nearest open store and had too little ${products[why.missing].name}. This method does not look anywhere else.`
      : `Sent to ${stores[why.store].name} because it is the nearest open store, ${one(why.km)} km away. Queue, stock elsewhere and free riders were not considered.`));
    return out;
  }
  const chosen = why.options.find((o) => o.store === why.chosen), nearest = why.options[0];
  const name = (o) => stores[o.store].name;
  const reasons = {
    nearest: () => `${name(chosen)} is the nearest store, and no other store was clearly faster. Estimate: ${minutes(chosen.eta)}.`,
    faster: () => `${name(nearest)} is nearest, but its estimate was ${minutes(nearest.eta)}. ${name(chosen)} could deliver in ${minutes(chosen.eta)}.`,
    spare: () => `${name(nearest)} is nearest and could have done it in ${minutes(nearest.eta)}, but it is in a surge. ${name(chosen)} could also be on time, in ${minutes(chosen.eta)}. That leaves a picker at ${name(nearest)} for an order only it can reach.`,
    leastHarm: () => `No store could make ${SETTINGS.targetMin} minutes. It went to ${name(chosen)}, estimate ${minutes(chosen.eta)}, where it holds up the fewest other customers.${side.alarms[nearest.store] || nearest.eta > chosen.eta ? "" : ` ${name(nearest)} keeps its pickers for orders that can still be on time.`}`,
    stock: () => (chosen ? `${name(nearest)} is nearest but had too little ${products[nearest.missing].name}. ${name(chosen)} had every item and an estimate of ${minutes(chosen.eta)}.` : `No open store within ${SETTINGS.engine.maxStoreKm} km had every item.`),
    closed: () => (chosen ? `${name(nearest)} is nearest but closed. ${name(chosen)} was the best open choice, estimate ${minutes(chosen.eta)}.` : `Every store within ${SETTINGS.engine.maxStoreKm} km was closed.`),
    spoils: () => `The ride from ${name(nearest)} is too long for the cold items: they would spoil. ${name(chosen)} was the next choice, estimate ${minutes(chosen.eta)}.`,
    turnedAway: () => `The best estimate without holding up other customers was ${minutes(why.best)}, from ${stores[why.bestStore].name}. Our limit is ${SETTINGS.engine.turnAwayMin} minutes, so the customer was told before paying.`,
  };
  out.push(p(reasons[why.factor]()));
  if (chosen) {
    out.push(p(`Picking done after ${minutes(chosen.pickAt)}, then ${chosen.riderWait < 0.5 ? "a rider straight away" : `${minutes(chosen.riderWait)} for a rider`}, then a ${minutes(chosen.ride)} ride. `
      + (order.promise > SETTINGS.targetMin ? `The customer was shown ${order.promise} minutes before paying.` : `The customer was promised ${SETTINGS.targetMin} minutes.`)));
  }
  const problem = (o) => ({ closed: "closed", stock: `no ${products[o.missing]?.name}`, spoils: "would spoil" })[o.out];
  out.push(table(["Stores within 5 km", "Distance", "Estimate"], why.options.slice(0, 6).map((o) => el("tr", { class: o.store === why.chosen ? "chosen" : null },
    el("th", { scope: "row" }, name(o)), el("td", {}, `${one(o.km)} km`), el("td", {}, o.out ? problem(o) : minutes(o.eta))))));
  return out;
}

function explainRider(side, i, sideNo) {
  const rider = side.riders[i], trip = rider.trip, why = rider.why;
  const home = stores[rider.home].name;
  const out = [el("h3", {}, `Rider ${rider.name}, from ${home}`)];
  if (trip) {
    const from = stores[trip.from].name, left = rider.stops.length;
    out.push(p(`Left ${from} at ${clockText(trip.leftAt)} with ${count(trip.orders.length, "bag")}. ${left === trip.orders.length ? "None delivered yet" : `${left} still to deliver`}.`));
    if (trip.why.rule === "nearest") out.push(p("Took the oldest bag that was ready. One order per rider, whatever else is waiting."));
    if (trip.why.rule === "simple") out.push(p("Took the oldest bags in the order they were placed. Nobody checked whether that made any of them late."));
    if (trip.why.rule === "engine") {
      const { tried, bags, minutes: tripMin, arrivals, aloneMinutes } = trip.why;
      out.push(p(`The engine compared ${count(tried, "possible trip")} from ${count(bags, "ready bag")} and picked this one. `
        + (trip.orders.length > 1
          ? `Going together takes ${minutes(tripMin)} for the round trip. Separate trips would take ${minutes(aloneMinutes)} of rider time.`
          : tried > 1 ? "Adding another bag would have made someone late, or was not worth the longer ride." : "It was the only bag ready.")));
      out.push(table(["Delivery order", "Expected", "Promised"], trip.orders.map((id, k) => el("tr", {},
        el("th", { scope: "row" }, `${orderName(id)} ${side.orders[id].state === "delivered" ? "(delivered)" : ""}`), el("td", {}, minutes(arrivals[k])), el("td", {}, minutes(side.orders[id].promise))))));
      out.push(fact("Minutes count from when each customer ordered."));
    }
    return out;
  }
  if (rider.status === "off") return [...out, p("Stopped riding because of the heavy rain. Comes back when it eases.")];
  if (rider.status === "idle") {
    const s = rider.at, store = side.stores[s];
    out.push(p(`Waiting at ${stores[s].name}${s !== rider.home ? `, borrowed from ${home}` : ""}. ${store.ready.length ? `${count(store.ready.length, "bag")} ${isAre(store.ready.length)} ready.` : "No bag is ready."}`));
    if (sideNo === TODAY) out.push(p("This rider serves one store only, even when another store nearby has a backlog."));
    else out.push(p(holdText(side, s) ?? "Nothing to carry yet."));
    if (sideNo === OURS && why?.type === "borrowed") out.push(p(borrowText(why)));
    return out;
  }
  const goal = stores[rider.base].name, left = distance(rider, stores[rider.base]);
  out.push(p(`Riding to ${goal} without bags, ${minutes(Math.max(1, rideMin(world, left)))} away.`));
  if (why?.type === "borrowed") out.push(p(borrowText(why)));
  if (why?.type === "home" || why?.type === "off") out.push(p(`${why.text}.`));
  if (why?.type === "next") {
    out.push(p(why.stays
      ? `After the last drop the engine compared nearby stores. No other store needed this rider clearly more than ${goal}.`
      : `After the last drop the engine compared nearby stores. This rider rescues the most orders at ${goal}.`));
    out.push(table(["Store", "Ride", "On-time orders gained"], why.options.map((o) => el("tr", { class: o.store === why.to ? "chosen" : null },
      el("th", { scope: "row" }, stores[o.store].name), el("td", {}, minutes(o.ride)), el("td", {}, one(Math.max(0, o.saved)))))));
  }
  return out;
}

const borrowText = (why) => `${stores[why.from].name} had ${count(why.idle, "idle rider")} and could spare one. ${stores[why.to].name} had ${count(why.waiting, "order")} waiting. `
  + `The ride takes ${minutes(why.ride)}, and the engine expected ${one(why.saved)} more orders on time because of it.`;

function holdText(side, s) {
  const hold = side.stores[s].hold;
  if (!hold || !side.stores[s].ready.length) return null;
  return {
    nearlyPicked: () => `Holding for a moment: order ${orderName(hold.order)} is nearly picked and fits the same trip.`,
    company: () => `Holding: order ${orderName(hold.order)} is already late, and a trip for it alone is not worth the rider's time yet. It goes when another bag can join, or at ${SETTINGS.engine.lateRescueMin} minutes.`,
    reserve: () => `Holding: order ${orderName(hold.order)} is already late, so the last riders here stay for orders that can still be on time. It goes at ${SETTINGS.engine.lateRescueMin} minutes at the latest, before the customer cancels.`,
  }[hold.type]();
}

function explainStore(side, s, sideNo) {
  const store = side.stores[s];
  const nearby = side.orders.filter((o) => o.zone === s && world.now - o.placedAt <= data.detector.windowMin);
  const normal = (normalPerHour(world, s) / 60) * data.detector.windowMin * (world.rain ? data.rainUplift : 1);
  const based = side.riders.filter((r) => r.base === s && r.status !== "off");
  const idle = based.filter((r) => r.status === "idle").length;
  const picking = store.pickers.filter((x) => x.order !== null).length;
  const out = [el("h3", {}, `${stores[s].name}${world.closed[s] ? ", closed" : ""}`)];
  out.push(p(`${count(nearby.length, "order")} nearby in the last ${data.detector.windowMin} minutes. Normal is ${one(normal)}.`));
  const line = (name, value) => el("tr", {}, el("th", { scope: "row" }, name), el("td", {}, value));
  out.push(el("table", {}, el("tbody", {},
    line("On the picking list", String(store.queue.length)), line("Being picked", `${picking} of ${store.pickers.length} pickers busy`),
    line("Bagged, waiting for a rider", String(store.ready.length)), line("Riders", `${idle} in the store, ${based.length - idle} out`))));
  if (world.closed[s]) { out.push(p("Takes no new orders. Bags that were already picked still go out.")); return out; }
  if (sideNo === TODAY) { out.push(p("Orders come here because it is the nearest store. They are picked and delivered first come, first served.")); return out; }

  const hold = holdText(side, s);
  if (hold && idle) out.push(p(hold));
  const alarm = side.alarms[s];
  if (alarm) {
    out.push(p(`Surge noticed at ${clockText(alarm.since)}. Orders that can be on time from another store go there, and so do orders that will be late anyway. The picking list here is kept for the rest.`));
    const sent = side.orders.filter((o) => o.zone === s && o.placedAt >= alarm.since);
    const away = sent.filter((o) => o.why.chosen !== null && o.why.chosen !== s).length, turned = sent.filter((o) => o.lostTo === "turnedAway").length;
    out.push(p(`Since then: ${sent.length - away - turned} kept here, ${away} sent to other stores, ${turned} turned away.`));
  }
  const guests = side.orders.filter((o) => o.store === s && o.zone !== s && o.endedAt === null).length;
  if (guests) out.push(p(`Also handling ${count(guests, "order")} from customers closer to another store.`));
  const lent = side.riders.filter((r) => r.home === s && r.base !== s).length, borrowed = based.filter((r) => r.home !== s).length;
  if (lent) out.push(p(`${count(lent, "rider")} lent to other stores.`));
  if (borrowed) out.push(p(`${count(borrowed, "rider")} borrowed from other stores.`));
  if (!alarm && !guests && !lent && !borrowed) out.push(p("Working normally. Each order goes to its nearest store and leaves with the next free rider."));
  return out;
}

/** The same choices as clicking the map, for keyboards and small screens. */
function fillLookup() {
  const side = world.sides[OURS], list = $("lookup");
  const group = (label, options) => (options.length ? el("optgroup", { label }, options.map(([value, text]) => el("option", { value }, text))) : null);
  list.replaceChildren(el("option", { value: "" }, "Choose one"), ...[
    group("Stores", stores.map((store, s) => [`store-${s}`, store.name])),
    group("Riders with bags", side.riders.flatMap((r, i) => (r.trip ? [[`rider-${i}`, `${r.name}, ${count(r.stops.length, "bag")}`]] : []))),
    group("Riders without bags", side.riders.flatMap((r, i) => (r.trip ? [] : [[`rider-${i}`, `${r.name}, ${{ idle: "in store", returning: "riding", off: "stopped" }[r.status]}`]]))),
    group("Orders waiting", side.open.filter((id) => side.orders[id].leftAt === null).slice(0, 60).map((id) => [`order-${id}`, `${orderName(id)}, ${Math.floor(world.now - side.orders[id].placedAt)} min`])),
    group("Latest orders turned away", side.orders.filter((o) => o.lostTo === "turnedAway").slice(-8).map((o) => [`order-${o.id}`, `${orderName(o.id)}, ${clockText(o.placedAt)}`])),
  ].filter(Boolean));
}

function hitTest(view, event) {
  const box = view.canvas.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
  let best = null, bestScore = Infinity;
  for (const hit of view.hits) {
    const d = Math.hypot(hit.x - x, hit.y - y);
    const score = d - (hit.first && d < 8 ? 20 : 0);       // a click inside the box means the store
    if (d <= hit.reach && score < bestScore) { best = hit; bestScore = score; }
  }
  return best && { side: view.side, type: best.type, id: best.id };
}

function stepSelection(view, direction) {
  const at = selected?.side === view.side && selected.type === "store" ? selected.id : direction > 0 ? -1 : 0;
  select({ side: view.side, type: "store", id: (at + direction + stores.length) % stores.length });
}

// ===================================================================== 6. activity log

let logShown = null;
function showLog() {
  const ours = world.sides[OURS].log.map((l) => ({ now: l.now, text: l.text }));
  const lines = [...ours, ...milestones()].sort((a, b) => b.now - a.now).slice(0, 40);
  const key = lines.map((l) => l.now + l.text).join("|");
  if (key === logShown) return;
  logShown = key;
  $("log").replaceChildren(...(lines.length ? lines : [{ now: 0, text: "Evening trading. All stores open" }]).map((l) => el("li", {}, el("time", {}, clockText(l.now)), el("span", {}, l.text))));
}

/** Moments when customers were lost, read from the orders themselves. */
function milestones() {
  return world.sides.flatMap((side, i) => {
    const lost = side.orders.filter((o) => o.lostTo === "cancelled").sort((a, b) => a.endedAt - b.endedAt);
    const who = i === TODAY ? "today's method" : "our engine";
    return [1, 10, 25, 50, 100, 150].filter((n) => lost.length >= n).map((n) => ({
      now: lost[n - 1].endedAt,
      text: n === 1 ? `First customer cancels with ${who}, after ${SETTINGS.cancelMin} minutes` : `${n} customers have now cancelled with ${who}`,
    }));
  });
}

// ===================================================================== 7. test 3 plans

const FUTURES = 4, AHEAD_MIN = 30;

function showPlans() {
  const box = $("plans");
  box.closest(".panel").classList.toggle("testing", planTest !== null);
  const current = world.sides[OURS].plan.key;
  if (!planTest) {
    box.replaceChildren(p(`Pauses the evening, copies it, and runs each plan ${AHEAD_MIN} minutes ahead.`),
      el("button", { class: "main", id: "test-plans", onclick: startPlanTest }, "Run the test"));
    return;
  }
  if (!planTest.done) {
    box.replaceChildren(p(`Running 3 plans from ${clockText(world.now)} to ${clockText(world.now + AHEAD_MIN)}.`),
      el("div", { class: "row" }, el("progress", { max: 1, value: 0, id: "plan-progress", "aria-label": "Plan test progress" }), el("button", { onclick: closePlanTest }, "Stop")));
    return;
  }
  const { results } = planTest;
  const best = Math.max(...results.map((r) => Math.round(100 * r.onTime)));
  box.replaceChildren(
    el("table", {}, el("thead", {}, el("tr", {}, ["Plan", "On time", "Lost", "Average", ""].map((h) => el("th", { scope: "col" }, h)))),
      el("tbody", {}, results.map((r) => el("tr", {},
        el("th", { scope: "row" }, PLANS[r.key].name, r.key === current ? el("small", {}, "Running now") : null),
        el("td", { class: Math.round(100 * r.onTime) === best ? "best" : null }, percent(r.onTime)), el("td", {}, whole(r.lost)), el("td", {}, minutes(r.average)),
        el("td", {}, el("button", { onclick: () => applyPlan(r.key), "aria-label": `Apply plan: ${PLANS[r.key].name}` }, "Apply")))))),
    el("div", { class: "row" }, el("span", {}, `Orders open now or placed by ${clockText(planTest.from + AHEAD_MIN)}. Average of ${FUTURES} possible futures; the real one is not used.`),
      el("button", { onclick: closePlanTest }, "Close")));
}

function startPlanTest() {
  const jobs = [];
  for (let f = 0; f < FUTURES; f++) for (const key of Object.keys(PLANS)) jobs.push({ key, future: f });
  planTest = { from: world.now, wasPlaying: playing, jobs, at: 0, steps: 0, copy: null, scores: [], done: false };
  setPlaying(false);
  showPlans();
}

/** A few milliseconds of planning per frame, so the page never freezes. */
function workOnPlanTest() {
  const steps = Math.round(AHEAD_MIN / STEP), until = performance.now() + 9;
  while (performance.now() < until && planTest.at < planTest.jobs.length) {
    const job = planTest.jobs[planTest.at];
    planTest.copy ??= copyForPlan(world, job.key, 50000 + world.tick * 10 + job.future);
    stepWorld(planTest.copy);
    if (++planTest.steps < steps) continue;
    planTest.scores.push({ ...job, score: scorePlan(planTest.copy, planTest.from) });
    Object.assign(planTest, { at: planTest.at + 1, steps: 0, copy: null });
  }
  const bar = $("plan-progress");
  if (bar) bar.value = (planTest.at + planTest.steps / steps) / planTest.jobs.length;
  if (planTest.at < planTest.jobs.length) return;
  planTest.done = true;
  planTest.results = Object.keys(PLANS).map((key) => {
    const mine = planTest.scores.filter((s) => s.key === key).map((s) => s.score);
    const mean = (f) => mine.reduce((sum, s) => sum + f(s), 0) / mine.length;
    return { key, onTime: mean((s) => s.onTimeShare ?? 0), lost: mean((s) => s.lostTotal), average: mean((s) => s.averageMin ?? 0) };
  });
  showPlans();
}

function closePlanTest() {
  const resume = planTest?.wasPlaying;
  planTest = null;
  showPlans();
  if (resume && !ended()) setPlaying(true);
}

function applyPlan(key) {
  applyEvent(world, { type: "plan", plan: key });
  closePlanTest();
  refresh(true);
}

// ===================================================================== 8. charts below the maps

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}
const swatch = (fill, hollow = false) => svg("svg", { width: 13, height: 13, "aria-hidden": "true" }, svg("circle", { cx: 6.5, cy: 6.5, r: 5, fill: hollow ? COLOUR.white : fill, stroke: COLOUR.tar, "stroke-width": 1.5 }));
const key = (...items) => el("div", { class: "key" }, items.map(([mark, text]) => el("span", {}, mark, text)));

const chart = { height: 250, left: 34, right: 12, top: 14, bottom: 24 };
function drawWaitingChart() {
  const box = $("waiting-chart"), width = box.clientWidth;
  if (!width) return;
  const [today, ours] = world.sides.map((side) => side.waiting);
  const endMin = Math.max(60, Math.ceil(world.now / 30) * 30);
  const top = Math.max(30, Math.ceil(Math.max(...world.sides.map((s) => s.peak.count)) / 20) * 20);
  const x = (min) => chart.left + (min / endMin) * (width - chart.left - chart.right);
  const y = (n) => chart.height - chart.bottom - (n / top) * (chart.height - chart.bottom - chart.top);
  const line = (list) => list.map((n, i) => `${i ? "L" : "M"}${x(i * 0.5).toFixed(1)} ${y(n).toFixed(1)}`).join("");
  const root = svg("svg", { width, height: chart.height, role: "img", "aria-label": "Orders waiting in stores over time, today's method and our engine" });
  world.surges.forEach((surge, s) => {
    if (!surge) return;
    const length = SETTINGS.surge.buildMin + SETTINGS.surge.holdMin + SETTINGS.surge.fadeMin, from = x(surge.start), to = Math.min(x(surge.start + length), width - chart.right);
    root.append(svg("rect", { x: from, y: chart.top, width: Math.max(0, to - from), height: y(0) - chart.top, fill: "#dfe6e6" }));
    const label = svg("text", { x: from + 5, y: chart.top + 13, class: "soft" });
    label.textContent = `${surge.size}x at ${SHORT[stores[s].name] ?? stores[s].name}`;
    root.append(label);
  });
  for (let n = 0; n <= top; n += top > 100 ? 40 : 20) {
    const label = svg("text", { x: chart.left - 7, y: y(n) + 4, "text-anchor": "end", class: "soft" });
    label.textContent = n;
    root.append(svg("line", { x1: chart.left, x2: width - chart.right, y1: y(n), y2: y(n), stroke: n ? "#d5dcdc" : COLOUR.tar, "stroke-width": 1 }), label);
  }
  for (let min = 0; min <= endMin; min += endMin > 120 ? 30 : 15) {
    const label = svg("text", { x: x(min), y: chart.height - 6, "text-anchor": min === 0 ? "start" : min === endMin ? "end" : "middle", class: "soft" });
    label.textContent = clockText(min);
    root.append(label);
  }
  const path = (d, stroke, w) => svg("path", { d, fill: "none", stroke, "stroke-width": w, "stroke-linejoin": "round" });
  root.append(path(line(today), COLOUR.tar, 2.2), path(line(ours), COLOUR.tar, 5), path(line(ours), COLOUR.taxi, 2.6));
  const hover = svg("g");
  root.append(hover);
  box.replaceChildren(root);
  root.addEventListener("pointermove", (event) => {
    const at = event.clientX - root.getBoundingClientRect().left;
    const i = Math.max(0, Math.min(today.length - 1, Math.round(((at - chart.left) / (width - chart.left - chart.right)) * endMin * 2)));
    hover.replaceChildren(svg("line", { x1: x(i / 2), x2: x(i / 2), y1: chart.top, y2: y(0), stroke: COLOUR.tar, "stroke-width": 1 }),
      svg("circle", { cx: x(i / 2), cy: y(today[i]), r: 4, fill: COLOUR.tar, stroke: "#fff" }), svg("circle", { cx: x(i / 2), cy: y(ours[i]), r: 4, fill: COLOUR.taxi, stroke: COLOUR.tar }));
    showTip(event, `${clockText(i / 2)}\nToday's method: ${today[i]} waiting\nOur engine: ${ours[i]} waiting`);
  });
  root.addEventListener("pointerleave", () => { hover.replaceChildren(); hideTip(); });
}

function showTip(event, text) {
  const tip = $("tip");
  tip.textContent = text;
  tip.hidden = false;
  const box = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(6, Math.min(innerWidth - box.width - 6, event.clientX + 14))}px`;
  tip.style.top = `${event.clientY - box.height - 12 < 6 ? event.clientY + 18 : event.clientY - box.height - 12}px`;
}
const hideTip = () => { $("tip").hidden = true; };

// ===================================================================== 9. benchmark

const BENCH_METHODS = ["nearest", "simple", "engine"];
const MEASURES = [
  ["onTime", "Delivered within 15 minutes", "%", 1], ["onTimeSurgeArea", "Same, customers near the surging store", "%", 1], ["onTimeOtherAreas", "Same, all other customers", "%", 1],
  ["averageMin", "Average delivery", " min", -1], ["slowest10Min", "Slowest 10% take over", " min", -1], ["lost", "Orders lost", "%", -1],
  ["lostCancelled", "  cancelled by the customer", "%", -1], ["lostStock", "  out of stock", "%", -1], ["lostTurnedAway", "  turned away before payment", "%", -1],
  ["spoiled", "Delivered with spoiled cold items", "%", -1], ["idleRiders", "Rider time spent idle in a store", "%", -1], ["perTrip", "Orders per trip", "", 1], ["peakWaiting", "Most orders waiting at once", "", -1],
];
const scenarioName = (s) => `${s.surge}x, ${s.rain ? "heavy rain" : "dry"}`;
const METHOD_MARK = { nearest: () => swatch(COLOUR.tar), simple: () => swatch(COLOUR.tar, true), engine: () => swatch(COLOUR.taxi) };

function showBenchmark() {
  const { scenarios, runs, seeds, surgeStore } = benchmark;
  const headline = scenarios.find((s) => s.surge === 20 && !s.rain), hardest = scenarios.find((s) => s.surge === 25 && s.rain);
  const mean = (s, m, k) => s.methods[m][k].mean;
  const choose = el("select", { id: "scenario" }, scenarios.map((s, i) => el("option", { value: i, selected: s === headline }, scenarioName(s))));
  const detail = el("div", { class: "scroll" });
  const showDetail = () => {
    const s = scenarios[choose.value];
    detail.replaceChildren(table(["", ...BENCH_METHODS.map((m) => METHODS[m])], MEASURES.map(([k, name, unit, direction]) => {
      const values = BENCH_METHODS.map((m) => s.methods[m][k]), best = Math.max(...values.map((v) => direction * v.mean));
      return el("tr", {}, el("th", { scope: "row", style: name.startsWith(" ") ? "padding-left:16px" : null }, name.trim()),
        values.map((v) => el("td", {}, direction * v.mean === best ? el("b", {}, `${one(v.mean)}${unit}`) : `${one(v.mean)}${unit}`, el("small", {}, `${whole(v.low)} to ${whole(v.high)}`))));
    })));
  };
  choose.addEventListener("change", showDetail);
  const strips = el("figure", { id: "strips" }), storesFigure = el("figure", { id: "store-dots" });
  $("benchmark").replaceChildren(
    p(`We tuned the engine on runs 1 to 20, froze it, then ran it once on runs ${seeds[0]} to ${seeds[1]}. Every method got the same orders. Each run scores the orders placed between 18:30 and 19:30, with a surge at ${surgeStore} from 18:35. Lost orders count as failures.`),
    p(`At 20x in dry weather our engine delivers ${one(mean(headline, "engine", "onTime"))}% of all orders within 15 minutes. Nearest rider delivers ${one(mean(headline, "nearest", "onTime"))}%. At 25x in heavy rain the gap shrinks to ${one(mean(hardest, "engine", "onTime"))}% against ${one(mean(hardest, "nearest", "onTime"))}%.`),
    el("h3", {}, "Share of orders delivered within 15 minutes, one dot per run"),
    key([METHOD_MARK.nearest(), "Nearest rider"], [METHOD_MARK.simple(), "Simple batching"], [METHOD_MARK.engine(), "Our engine"], [document.createTextNode(""), "Upright line: average"]),
    strips,
    el("h3", {}, "Every measure, including the ones we lose"),
    el("div", { class: "pick" }, el("label", { for: "scenario" }, "Situation"), choose), detail,
    el("p", { class: "note" }, `Averages over ${runs} runs. Small figures: the middle 80% of runs. Bold: best of the three.`),
    el("h3", {}, "Does it only work at Chembur?"),
    p("We tuned with surges at Chembur only. Here a 20x surge hits each store in turn, dry weather, same unseen runs."),
    storesFigure,
    el("h3", {}, "What each part adds"),
    el("div", { class: "scroll" }, table(["On time", ...scenarios.map(scenarioName)], [
      ["Batching only", benchmark.plans.batching.map((x) => x.onTime.mean)], ["Batching and borrowed riders", benchmark.plans.borrow.map((x) => x.onTime.mean)],
      ["Both, plus honest promises", scenarios.map((s) => s.methods.engine.onTime.mean)],
    ].map(([name, values]) => el("tr", {}, el("th", { scope: "row" }, name), values.map((v) => el("td", {}, `${one(v)}%`)))))),
    p(partsSentence()),
  );
  showDetail();
}

/** What borrowed riders and honest promises added on top of the first plan, in points of on-time share. */
function partsSentence() {
  const gains = (rain) => benchmark.scenarios.flatMap((s, i) => (s.rain === rain ? [s.methods.engine.onTime.mean - benchmark.plans.batching[i].onTime.mean] : []));
  const span = (list) => `${one(Math.min(...list))} to ${one(Math.max(...list))}`;
  return `Even the first plan, with our store choice, picking order and batching, is far ahead of nearest rider. Borrowed riders and honest promises together change the result by ${span(gains(false))} points in dry weather and ${span(gains(true))} points in heavy rain.`;
}

function drawStrips() {
  const box = $("strips"), width = box?.clientWidth;
  if (!width) return;
  const labelW = width < 520 ? 0 : 118, right = 46, row = 15, group = 3 * row + (labelW ? 20 : 36), top = labelW ? 4 : 18;
  const x = (v) => labelW + 6 + (v / 100) * (width - labelW - right - 6);
  const height = top + benchmark.scenarios.length * group + 14;
  const root = svg("svg", { width, height, role: "img", "aria-label": "Dot chart of on-time share for each of 40 runs, six situations and three methods. The table below gives the averages." });
  for (let v = 0; v <= 100; v += 25) {
    const label = svg("text", { x: x(v), y: height - 1, "text-anchor": "middle", class: "soft" });
    label.textContent = `${v}%`;
    root.append(svg("line", { x1: x(v), x2: x(v), y1: 0, y2: height - 16, stroke: "#d5dcdc" }), label);
  }
  benchmark.scenarios.forEach((s, g) => {
    const y0 = top + g * group;
    const title = svg("text", { x: 0, y: labelW ? y0 + row * 1.5 + 4 : y0 - 4, class: "strong" });
    title.textContent = scenarioName(s);
    root.append(title);
    BENCH_METHODS.forEach((m, i) => {
      const y = y0 + i * row + row / 2;
      s.onTimeByRun[m].forEach((v, r) => {
        const dot = svg("circle", { cx: x(v), cy: y, r: 3.6, fill: m === "engine" ? COLOUR.taxi : m === "simple" ? COLOUR.white : COLOUR.tar, "fill-opacity": m === "simple" ? 1 : .75, stroke: m === "nearest" ? COLOUR.white : COLOUR.tar, "stroke-width": .8 });
        dot.dataset.tip = `${METHODS[m]}, ${scenarioName(s)}\nRun ${benchmark.seeds[0] + r}: ${v}% on time`;
        root.append(dot);
      });
      const average = s.methods[m].onTime.mean;
      const label = svg("text", { x: width, y: y + 4, "text-anchor": "end", class: m === "engine" ? "strong" : "" });
      label.textContent = `${one(average)}%`;
      root.append(svg("rect", { x: x(average) - 2, y: y - 7, width: 4, height: 14, fill: COLOUR.tar, stroke: COLOUR.pavement, "stroke-width": 1 }), label);
    });
  });
  box.replaceChildren(root);
}

function drawStoreDots() {
  const box = $("store-dots"), width = box?.clientWidth;
  if (!width) return;
  const labelW = width < 520 ? 118 : 160, row = 26, height = benchmark.stores.length * row + 20;
  const x = (v) => labelW + (v / 100) * (width - labelW - 40);
  const root = svg("svg", { width, height, role: "img", "aria-label": "On-time share when each store has a 20x surge, nearest rider against our engine" });
  for (let v = 0; v <= 100; v += 25) {
    const label = svg("text", { x: x(v), y: height - 1, "text-anchor": "middle", class: "soft" });
    label.textContent = `${v}%`;
    root.append(svg("line", { x1: x(v), x2: x(v), y1: 0, y2: height - 16, stroke: "#d5dcdc" }), label);
  }
  const put = (text, at, y, anchor, cls = "") => { const t = svg("text", { x: at, y: y + 4, "text-anchor": anchor, class: cls }); t.textContent = text; root.append(t); };
  benchmark.stores.forEach((s, i) => {
    const y = i * row + 13, a = s.onTime.nearest.mean, b = s.onTime.engine.mean;
    put(width < 520 ? SHORT[s.name] ?? s.name : s.name, 0, y, "start");
    root.append(svg("line", { x1: x(a), x2: x(b), y1: y, y2: y, stroke: COLOUR.rule, "stroke-width": 3 }));
    for (const [v, fill, m] of [[a, COLOUR.tar, "nearest"], [b, COLOUR.taxi, "engine"]]) {
      const dot = svg("circle", { cx: x(v), cy: y, r: 6, fill, stroke: COLOUR.tar, "stroke-width": 1.5 });
      dot.dataset.tip = `${s.name}, 20x\n${METHODS[m]}: ${one(v)}% on time\nMiddle 80% of runs: ${whole(s.onTime[m].low)} to ${whole(s.onTime[m].high)}%`;
      root.append(dot);
    }
    put(`${whole(a)}%`, x(a) - 11, y, "end");
    put(`${whole(b)}%`, x(b) + 11, y, "start", "strong");
  });
  box.replaceChildren(root);
}

/** Sentences are built from benchmark.json, so they stay true if the benchmark changes. */
function showWeakSpots() {
  const pick = (surge, rain) => benchmark.scenarios.find((s) => s.surge === surge && s.rain === rain).methods;
  const dry = pick(20, false), wet = pick(20, true), worst = pick(25, true);
  const range = (k) => `${one(dry.nearest[k].mean)}% to ${one(dry.engine[k].mean)}% at 20x dry, and from ${one(wet.nearest[k].mean)}% to ${one(wet.engine[k].mean)}% at 20x in heavy rain`;
  const items = [];
  if (wet.engine.onTimeOtherAreas.mean < wet.nearest.onTimeOtherAreas.mean) items.push(["Quiet areas pay for the rescue. ", `Customers away from the surge get fewer deliveries within 15 minutes: from ${range("onTimeOtherAreas")}. Their stores and riders are helping Chembur.`]);
  if (worst.engine.slowest10Min.mean > worst.nearest.slowest10Min.mean) items.push(["Our slowest deliveries are slower. ", `At 25x in heavy rain our slowest 10% take over ${whole(worst.engine.slowest10Min.mean)} minutes, against ${whole(worst.nearest.slowest10Min.mean)} with nearest rider. Part of the reason is that nearest rider loses ${whole(worst.nearest.lost.mean)}% of its orders, and a lost order has no delivery time.`]);
  if (dry.engine.averageMin.mean > dry.nearest.averageMin.mean) items.push(["The average delivery is not faster at 20x. ", `It is ${one(dry.engine.averageMin.mean)} minutes in dry weather, against ${one(dry.nearest.averageMin.mean)}. Again, the other side only counts the orders it managed to deliver.`]);
  if (dry.engine.spoiled.mean > dry.nearest.spoiled.mean) items.push(["More cold items spoil. ", `${one(dry.engine.spoiled.mean)}% of orders against ${one(dry.nearest.spoiled.mean)}% at 20x dry. Rescued orders travel further.`]);
  items.push(["We turn customers away. ", `At 25x in heavy rain that is ${one(worst.engine.lostTurnedAway.mean)}% of orders. We count every one as a failure.`]);
  items.push(["Nobody delivers everything on time. ", `Four pickers can pick 80 orders an hour, and a 20x surge brings about ${whole(normalAtDemo(CHEMBUR) * 20)}. Even our engine misses 15 minutes for ${whole(100 - dry.engine.onTime.mean)}% of orders at 20x.`]);
  $("weak").replaceChildren(el("ul", {}, items.map(([lead, text]) => el("li", {}, el("b", {}, lead), text))));
}
const normalAtDemo = (s) => data.normal.ordersPerHour[s][data.normal.slots.indexOf("18:30")];

// ===================================================================== 10. what the data shows

function showData() {
  const f = data.findings, e = f.forecastError;
  const better = Math.round(100 * (1 - e.lightgbm / e.usualAverage));
  const detection = f.detection.map((d) => el("tr", {}, el("th", { scope: "row" }, `${d.surge} times normal`), el("td", {}, `${one(d.sudden.medianMin)} min`), el("td", {}, `${one(d.sudden.slowest10pctMin)} min`), el("td", {}, `${one(d.gradual.medianMin)} min`)));
  const busiest = Math.max(...data.hexagons.map((h) => h.perDay)) / data.hexagons.reduce((sum, h) => sum + h.perDay, 0);
  $("data").replaceChildren(el("div", { class: "twin" },
    el("div", {},
      p(`We analysed ${f.orders.toLocaleString("en-IN")} simulated orders over ${f.days} days.`),
      el("h3", {}, "Demand is spread out"),
      p(`Orders come from ${f.hexagons} hexagons of about 0.7 square kilometres each. The 10 busiest hold ${percent(f.top10Share)} of all orders. The busiest one holds ${one(100 * busiest)}%.`),
      el("h3", {}, "Forecasting helps a little"),
      p(`We trained LightGBM on ${f.days - f.testDays} days and tested it on the last ${f.testDays}. It is only about ${better}% better than the usual average for that time of day. We use it to know what normal looks like: about ${whole(f.normalPerHour)} orders an hour per store in the evening. It does not predict surges.`),
    table(["Average error, orders per half hour", ""], [["LightGBM", e.lightgbm], ["Usual average for that time of day", e.usualAverage], ["Average of the last 60 minutes", e.movingAverage60min]]
      .map(([name, v]) => el("tr", {}, el("th", { scope: "row" }, name), el("td", {}, v.toFixed(2))))),
    el("h3", {}, "A surge is easy to notice quickly"),
    p(`The detector compares the last ${data.detector.windowMin} minutes with the normal level and asks how likely that count is by chance. The same check runs in the page.`),
    table(["Surge", "Typical time to notice", "Slowest 10% take over", "If it builds up over 2 min"], detection),
    p(`On the ${f.testDays} test days it raised ${one(f.falseAlarmsPerDay)} false alarms a day across all ${stores.length} stores, checking after every order. Checking separate 5-minute blocks instead would give ${f.falseAlarmsPerDayInBlocks.toFixed(2)}, but it would notice surges later.`),
    el("h3", {}, "Rain raises demand"),
    p(`In evening hours with more than ${f.heavyRainMm} mm of rain, stores got ${percent(data.rainUplift - 1)} more orders than on dry evenings. That comes from only ${f.heavyRainSlots} half hours, so treat it as rough.`)),
    el("figure", { id: "demand-map" })));
}

function drawDemandMap() {
  const box = $("demand-map"), width = Math.min(240, box?.clientWidth ?? 0);
  if (!width) return;
  const scale = width / (bounds.x1 - bounds.x0), height = scale * (bounds.y1 - bounds.y0);
  const most = Math.max(...data.hexagons.map((h) => h.perDay));
  const cuts = [0, 5, 10, 20, 35];
  const root = svg("svg", { width, height, role: "img", "aria-label": "Average orders per day in each hexagon" });
  for (const cell of data.hexagons) {
    const shape = svg("polygon", { points: cell.outline.map(([x, y]) => `${((x - bounds.x0) * scale).toFixed(1)},${((bounds.y1 - y) * scale).toFixed(1)}`).join(" "), fill: ["#e3e3dc", "#c9cbc0", "#a3a698", "#747868", "#454a3c"][cuts.findLastIndex((c) => cell.perDay >= c)], stroke: COLOUR.pavement });
    shape.dataset.tip = `${one(cell.perDay)} orders a day`;
    root.append(shape);
  }
  for (const s of stores) root.append(svg("rect", { x: (s.x - bounds.x0) * scale - 3.5, y: (bounds.y1 - s.y) * scale - 3.5, width: 7, height: 7, fill: COLOUR.white, stroke: COLOUR.tar, "stroke-width": 1.5, "pointer-events": "none" }));
  box.replaceChildren(root, el("figcaption", { class: "note" }, `Average orders a day per hexagon, from under 5 (light) to ${whole(most)} (dark). Squares are stores.`));
}

// ===================================================================== 11. assumptions

function showAssumptions() {
  const s = SETTINGS, row = (name, value) => el("tr", {}, el("th", { scope: "row" }, name), el("td", { class: "text" }, value));
  $("assumptions").replaceChildren(
    p("Only the store coordinates are real. Orders, customers, stock, riders, rain and events are simulated, and there is no personal data. The rules below are the same for both maps."),
    table(["Setting", "Value"], [
      row("Demo starts at", clockText(0)),
      row("Normal demand", `From the forecast, by store and half hour: ${whole(Math.min(...stores.map((_, i) => normalAtDemo(i))))} to ${whole(Math.max(...stores.map((_, i) => normalAtDemo(i))))} orders an hour at 18:30`),
      row("Surge", `1x to ${s.surge.maxSize}x at one store. Builds over ${s.surge.buildMin} minutes, lasts ${s.surge.holdMin}, fades over ${s.surge.fadeMin}`),
      row("Pickers", `${stores[0].pickers} per store, ${stores[0].pickMin} minutes per order`),
      row("Riders", `${stores[0].riders.length} per store, ${s.riderKmh} km/h, road distance ${s.roadFactor} times the straight line`),
      row("Handover at the door", `${s.handoverMin} minutes`),
      row("Heavy rain", `Rides take ${s.rain.travelFactor} times as long, ${100 * s.rain.ridersStop}% of riders stop after their current trip, and stores without a surge get ${percent(data.rainUplift - 1)} more orders. A 20x surge stays 20x`),
      row("Delivery target", `${s.targetMin} minutes from the order, including the handover`),
      row("Customer cancels", `If the order has not left the store after ${s.cancelMin} minutes`),
      row("Cold items spoil", `Frozen after ${s.spoilMin.frozen} minutes from picking, chilled after ${s.spoilMin.chilled}`),
      row("Closed store", "Takes no new orders. Bags already picked still go out; the rest move to another store"),
    ]),
    p("The left side is meant to be a fair opponent. It picks in order without pause, sends the first free rider, skips closed stores, and simple batching rides the shortest route."),
    p("The share on the maps counts orders that have a result, plus open orders already past 15 minutes. Orders younger than that have not failed yet, so they are left out until they do or arrive."));
}

// ===================================================================== 12. controls and the main loop

const chosenStore = () => Number($("store").value);
function showCloseButton() { setText($("close"), `${world.closed[chosenStore()] ? "Reopen" : "Close"} ${stores[chosenStore()].name}`); }

function change(event) {
  if (planTest) closePlanTest();            // a test of the old situation would mislead
  applyEvent(world, event);
  if (!playing && !ended()) setPlaying(true);
  refresh(true);
}

function wireControls() {
  $("store").replaceChildren(...stores.map((store, s) => el("option", { value: s, selected: s === CHEMBUR }, store.name)));
  $("store").addEventListener("change", showCloseButton);
  $("size").addEventListener("input", () => setText($("size-text"), `${$("size").value}x`));
  $("surge").addEventListener("click", () => {
    if (ended()) return;
    surgeWaiting = false;                   // the judge has taken over, so the demo surge stays away
    change({ type: "surge", store: chosenStore(), size: Number($("size").value) });
  });
  $("rain").addEventListener("click", () => {
    const on = !world.rain;
    $("rain").setAttribute("aria-pressed", String(on));
    change({ type: "rain", on });
  });
  $("close").addEventListener("click", () => {
    change({ type: "closed", store: chosenStore(), closed: !world.closed[chosenStore()] });
    showCloseButton();
  });
  $("play").addEventListener("click", () => {
    if (ended()) return startEvening();
    if (planTest) return closePlanTest(), setPlaying(true);
    setPlaying(!playing);
    refresh(true);
  });
  $("speed").addEventListener("change", () => { speed = Number($("speed").value); });
  $("restart").addEventListener("click", startEvening);
  $("another").addEventListener("click", () => { seed++; startEvening(); });
  $("method").addEventListener("change", () => {
    // Replays the same evening from 18:30 under the other method, so its scores are never a mixture.
    world.sides[TODAY] = replaySide(world, $("method").value);
    if (selected?.side === TODAY && selected.type === "order") selected = null;
    rememberPositions();
    refresh(true);
  });
  $("lookup").addEventListener("pointerdown", fillLookup);
  $("lookup").addEventListener("focus", fillLookup);
  $("lookup").addEventListener("change", () => {
    const [type, id] = $("lookup").value.split("-");
    if (type) select({ side: OURS, type, id: Number(id) });
  });
  for (const view of canvases) {
    view.canvas.addEventListener("click", (event) => { select(hitTest(view, event)); });
    view.canvas.addEventListener("pointermove", (event) => { view.canvas.style.cursor = hitTest(view, event) ? "pointer" : "default"; });
    view.canvas.addEventListener("keydown", (event) => {
      const direction = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (direction) { event.preventDefault(); stepSelection(view, direction); }
      if (event.key === "Escape") select(null);
    });
    view.canvas.setAttribute("aria-label", `Map for ${view.side === TODAY ? "today's method" : "our engine"}. Arrow keys move between stores and explain each one.`);
  }
  document.addEventListener("pointermove", (event) => {
    const mark = event.target.closest?.("[data-tip]");
    if (mark) showTip(event, mark.dataset.tip);
    else if (!event.target.closest?.("#waiting-chart")) hideTip();
  });
  addEventListener("resize", drawStillCharts);
}

function drawStillCharts() { drawStrips(); drawStoreDots(); drawDemandMap(); drawWaitingChart(); }

function refresh(now = false) {
  setText($("clock"), clockText(world.now));
  showScores();
  stateSentence();
  showWhy(now);
  showLog();
  $("surge").disabled = $("rain").disabled = $("close").disabled = ended();
}

let lastFrame = performance.now(), lastRefresh = 0, lastChart = 0;
function frame(now) {
  const seconds = Math.min(0.1, (now - lastFrame) / 1000);     // a hidden tab must not jump ahead
  lastFrame = now;
  if (planTest && !planTest.done) workOnPlanTest();
  advance(seconds);
  const between = playing ? Math.min(1, owed / STEP) : 1;
  for (const view of canvases) drawMap(view, between);
  drawGauge();
  if (now - lastRefresh > 160) { lastRefresh = now; refresh(); }
  if (now - lastChart > 600) { lastChart = now; drawWaitingChart(); }
  requestAnimationFrame(frame);
}

buildScores();
showBenchmark();
showWeakSpots();
showData();
showAssumptions();
$("chart-note").replaceChildren("This is the live evening from the maps above. ", "Fewer waiting orders is better.");
$("chart-note").after(key([swatch(COLOUR.tar), "Today's method"], [swatch(COLOUR.taxi), "Our engine"]));
wireControls();
startEvening();
drawStillCharts();
document.fonts?.ready.then(drawStillCharts);
requestAnimationFrame(frame);
