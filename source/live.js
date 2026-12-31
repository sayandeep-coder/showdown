/*
 * live.js: the live map page. It runs the engine, draws what the engine did, and passes on what people press.
 * Nothing here decides anything about an order or a rider.
 *
 *   1  the evening        starting, stepping and changing the simulation
 *   2  the camera         one camera, shared by both maps
 *   3  drawing the map    areas, boundaries, stores, bikes, rain
 *   4  the panel          what is happening, the numbers, the buttons
 *   5  asking the map     clicking an area, a store or a bike
 *   6  the main loop
 */
import {
  applyEvent, arrivalTimes, clockText, countWaiting, distance, estimateArea, middleOf, rideMin, scoreSide, SETTINGS, stepWorld, surgeRunning,
  waitingAt,
} from "./engine.js";
import { buildCity, buildHexagons, drawCity, findRoute, hexagonAt, landColour, placeOn } from "./city.js";
import { createFeed, readFeed } from "./decisions.js";
import { buildDesk, orderOnMap, refreshDesk, resetDesk } from "./desk.js";
import { bikeSize, BOX_OFFSET, COLOUR, createSmear, createStamps, drawRain } from "./art.js";
import { $, clamp, DATA, el, setText } from "./page.js";
import { findScenario, playScript, SCENARIOS, scriptOf, startScenario } from "./scenarios.js";

/** Moves a value towards its goal at the same pace on slow and fast screens. */
const ease = (value, goal, perSecond, dt) => goal + (value - goal) * Math.exp(-perSecond * dt);

const data = DATA.web;
export const city = buildCity(DATA.map);
export const hexes = buildHexagons(data.hexagons);
const stillness = matchMedia("(prefers-reduced-motion: reduce)");
const FONT = (weight, size, stretch = "condensed") => `${weight} ${stretch} ${size}px "Anek Latin", sans-serif`;

const SPEEDS = [1, 2, 4], NEARBY_KM = 4.6;
const ENOUGH = 20;                        // orders before a share says anything
const CHEMBUR = data.stores.findIndex((s) => s.name === "Chembur");      // where the ready-made situations happen
const LAST_MIN = SETTINGS.endClock - SETTINGS.startClock;
const NEAREST = 0, OURS = 1;              // the two sides of every world: without and with APP_NAME

// ===================================================================== 1. the evening

const state = {
  world: null, playing: true, speed: 1, ahead: 0,     // ahead: part of the next step already shown, 0 to 1
  store: CHEMBUR,
  scenario: findScenario("normal"), script: [], changed: false,       // changed: somebody pressed something since it started
  feed: createFeed(),                                                 // what the engine decided, for the list beside the map
  ideas: { shift: true, borrow: true, group: true },
  view: "both", selection: null,                      // view: without, with or both
};
const evening = () => state.world;
const isOver = () => evening().now >= LAST_MIN - 1e-6;
const isStopped = () => !state.playing || isOver();
/** How long ago the last surge began, in minutes, or the evening if there was none. "Stop the surge" does not change it. */
const sinceSurge = () => evening().now - (evening().events.findLast((e) => e.type === "surge")?.tick ?? 0) * SETTINGS.stepMin;
const isBusy = () => surgeRunning(evening().surges[state.store], evening().now);
const nameOf = (s) => data.stores[s].name;
/** With all three on, the full engine decides. It also packs at the right time, and says no early. */
const plan = () => ({ ...state.ideas, auto: Object.values(state.ideas).every(Boolean) });
let looks = [];                           // what the eye has seen so far on each side: fading colours, bike positions

/** The same situation always starts from the same moment with the same orders. */
function startEvening() {
  state.feed = createFeed();
  state.world = startScenario(data, { plan: plan(), seen: (world) => readFeed(state.feed, world, world.sides[OURS]) });
  state.script = scriptOf(state.scenario, CHEMBUR);
  state.store = CHEMBUR;
  state.ahead = 0;
  state.selection = null;
  state.changed = false;
  looks = state.world.sides.map(newLook);
  looks.forEach((look, i) => { countOrders(i); look.level.set(look.waiting); });
  runScript();
  resetDesk();
}

const takeNotes = () => readFeed(state.feed, evening(), evening().sides[OURS]);
/** What the situation has planned for this moment, for example that a store closes. */
function runScript() {
  if (!playScript(evening(), state.script)) return;
  takeNotes();
  if (live) { moveCamera(wholeView()); refresh(); }
}

/** One of the buttons above the map: everything goes back to its normal setting, and the situation starts. */
function startSituation(key) {
  const found = findScenario(key);
  if (!found) return;
  state.scenario = found;
  for (const idea of Object.keys(state.ideas)) state.ideas[idea] = true;
  $("size").value = found.surge ?? 20;
  state.playing = true;
  startEvening();
  lastNumbers = 0;
}

function change(event) {
  applyEvent(evening(), event);
  state.changed = true;
  takeNotes();
  refresh();
}

function advance(seconds) {
  if (isStopped()) return;
  state.ahead += (seconds * state.speed) / SETTINGS.stepMin;
  for (let n = 0; state.ahead >= 1 && n < 8 && !isOver(); n++) {
    stepWorld(evening());
    takeNotes();
    runScript();
    state.ahead--;
    looks.forEach((_, i) => countOrders(i));
  }
  if (isOver()) { state.ahead = 0; refresh(); }
  state.ahead = Math.min(state.ahead, 1);
}

function countOrders(i) {
  const side = evening().sides[i], { waiting } = looks[i];
  waiting.fill(0);
  for (const id of side.open) if (side.orders[id].leftAt === null) waiting[side.orders[id].hex]++;
}

// ===================================================================== 2. the camera

const canvas = $("map"), ctx = canvas.getContext("2d", { alpha: false });
const screen = { w: 0, h: 0, dpr: 1, narrow: false };                // the size of the map, not of the window
const camera = { x: 0, y: 0, scale: 60, cos: 1, sin: 0 };
let glide = null, split = 1, wet = 0;                                // split and wet move smoothly between 0 and 1

/**
 * On a wide screen the map is turned so the row of stores runs from left to right, like the line map
 * in a Mumbai train. North is then to the right. On an upright screen, north is up.
 */
function measure() {
  const box = canvas.parentElement;
  screen.dpr = Math.min(2, devicePixelRatio || 1);
  screen.w = box.clientWidth;
  screen.h = box.clientHeight;
  screen.narrow = screen.w <= 700;
  canvas.width = Math.round(screen.w * screen.dpr);
  canvas.height = Math.round(screen.h * screen.dpr);
  const turn = screen.w > screen.h * 1.15 ? (79 * Math.PI) / 180 : 0;
  camera.cos = Math.cos(turn);
  camera.sin = Math.sin(turn);
  $("needle").style.rotate = `${turn}rad`;
}

const toTurned = (x, y) => [camera.cos * x + camera.sin * y, camera.sin * x - camera.cos * y];      // also its own reverse
const toScreen = (pane, x, y) => {
  const [a, b] = toTurned(x - camera.x, y - camera.y);
  return [pane.x + pane.w / 2 + a * camera.scale, pane.h / 2 + b * camera.scale];
};
const toCity = (pane, sx, sy) => {
  const [a, b] = toTurned((sx - pane.x - pane.w / 2) / camera.scale, (sy - pane.h / 2) / camera.scale);
  return [a + camera.x, b + camera.y];
};

/** One map, or two beside each other. The line between them slides in from the left. */
function panes() {
  const line = (screen.w / 2) * split;
  const list = [{ side: state.view === "without" ? NEAREST : OURS, x: line, w: screen.w - line, h: screen.h }];
  if (split > 0.001) list.unshift({ side: NEAREST, x: 0, w: line, h: screen.h });
  return list;
}

/** The view for the present moment: every store, or during a surge the busy store and its neighbours. */
function wholeView() {
  const w = state.view === "both" ? screen.w / 2 : screen.w;
  const near = data.stores.map((s) => !isBusy() || distance(s, data.stores[state.store]) < NEARBY_KM);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  hexes.shapes.forEach((ring, hex) => {
    if (!near[evening().storesNear[hex][0]]) return;
    for (const corner of ring) {
      const [a, b] = toTurned(...corner);
      x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b);
    }
  });
  const top = screen.narrow ? 56 : 74, bottom = 22, width = (x1 - x0) * (w < 320 ? 0.8 : 1);      // on half a phone the thin outskirts may run off the side
  const scale = Math.min((w - 16) / width, (screen.h - top - bottom) / (y1 - y0));
  const [x, y] = toTurned((x0 + x1) / 2, (y0 + y1) / 2 - (top - bottom) / 2 / scale);
  return { x, y, scale };
}

function moveCamera(goal, seconds = 0.7) {
  if (stillness.matches || seconds === 0) { Object.assign(camera, goal); glide = null; return; }
  glide = { from: { x: camera.x, y: camera.y, scale: camera.scale }, goal, age: 0, seconds };
}

function stepCamera(dt) {
  if (glide) {
    glide.age += dt;
    const t = Math.min(1, glide.age / glide.seconds), k = t * t * (3 - 2 * t), { from, goal } = glide;
    camera.scale = from.scale * (goal.scale / from.scale) ** k;
    camera.x = from.x + (goal.x - from.x) * k;
    camera.y = from.y + (goal.y - from.y) * k;
    if (t === 1) glide = null;
  }
  const goal = state.view === "both" ? 1 : 0;
  split = stillness.matches || Math.abs(split - goal) < 0.002 ? goal : ease(split, goal, 7, dt);
  wet = Math.abs(wet - evening().rain) < 0.005 ? +evening().rain : ease(wet, +evening().rain, 2.2, dt);
}

function zoomAt(pane, sx, sy, factor) {
  const [x, y] = toCity(pane, sx, sy);
  camera.scale = clamp(camera.scale * factor, screen.narrow ? 22 : 34, 620);
  const [nx, ny] = toCity(pane, sx, sy);
  camera.x = clamp(camera.x + x - nx, -8, 8);
  camera.y = clamp(camera.y + y - ny, -10, 10);
  glide = null;
}

function drag(dx, dy) {
  const [x, y] = toTurned(-dx / camera.scale, -dy / camera.scale);
  camera.x = clamp(camera.x + x, -8, 8);
  camera.y = clamp(camera.y + y, -10, 10);
  glide = null;
}

// ------------------------------------------------ the city below, kept as a picture

const MARGIN = 1.4;                       // the picture is larger than the screen, so dragging rarely needs a new one
const ground = { dry: null, wet: null };

function groundPicture(kind) {
  const old = ground[kind], now = performance.now();
  if (old) {
    const [dx, dy] = toTurned(old.x - camera.x, old.y - camera.y).map((v) => Math.abs(v * camera.scale));
    const covers = dx < (screen.w * (MARGIN - 1)) / 2 && dy < (screen.h * (MARGIN - 1)) / 2;
    const fits = old.scale === camera.scale && old.cos === camera.cos && old.w === screen.w && old.h === screen.h;
    if (fits && covers) return old;
    if (old.cos === camera.cos && now - old.at < 90) return old;      // while zooming, stretch the old picture for a moment
  }
  const picture = old?.canvas ?? document.createElement("canvas");
  const w = Math.round(screen.w * MARGIN * screen.dpr), h = Math.round(screen.h * MARGIN * screen.dpr), k = camera.scale * screen.dpr;
  if (picture.width !== w || picture.height !== h) { picture.width = w; picture.height = h; }
  const paint = picture.getContext("2d", { alpha: false });
  paint.setTransform(1, 0, 0, 1, 0, 0);
  paint.fillStyle = landColour(kind === "wet");
  paint.fillRect(0, 0, w, h);
  paint.setTransform(camera.cos * k, camera.sin * k, camera.sin * k, -camera.cos * k, w / 2, h / 2);
  paint.translate(-camera.x, -camera.y);
  drawCity(paint, city, camera.scale, kind === "wet");
  return (ground[kind] = { canvas: picture, x: camera.x, y: camera.y, scale: camera.scale, cos: camera.cos, w: screen.w, h: screen.h, at: now });
}

function drawGround(pane) {
  for (const [kind, strength] of [["dry", 1], ["wet", wet]]) {
    if (strength === 0 || (kind === "dry" && wet === 1)) continue;
    const picture = groundPicture(kind), k = camera.scale / picture.scale;
    const [x, y] = toScreen(pane, picture.x, picture.y);
    const w = (picture.canvas.width / screen.dpr) * k, h = (picture.canvas.height / screen.dpr) * k;
    const snap = (v) => Math.round(v * screen.dpr) / screen.dpr;      // whole pixels keep thin streets sharp
    ctx.globalAlpha = strength;
    ctx.drawImage(picture.canvas, snap(x - w / 2), snap(y - h / 2), w, h);
  }
  ctx.globalAlpha = 1;
}

// ===================================================================== 3. drawing the map

const stamp = createStamps();
const smears = { nearest: createSmear("rgba(240,246,246,.8)"), engine: createSmear("rgba(242,177,0,.85)"), store: createSmear("rgba(240,246,246,.75)") };

function newLook(side) {
  const count = data.hexagons.length;
  return {
    waiting: new Float32Array(count),     // orders waiting in each area now
    level: new Float32Array(count),       // the same, moving smoothly
    lines: new Float32Array(hexes.edges.length),
    bikes: side.riders.map(() => ({ x: null, y: null, angle: 0, dx: 0, dy: 0, parked: null, sx: 0, sy: 0 })),
    labels: data.stores.map(() => 0),
  };
}

/** Darker for more waiting orders. The steps are largest for the first few orders, where they matter most. */
const inkFor = (n) => (n < 1 ? n * 0.16 : 0.16 + 0.68 * Math.min(1, (n - 1) / 13) ** 0.75);

function drawHexagons(pane, side, look, dt) {
  const corners = hexes.shapes.map((ring) => ring.map(([x, y]) => toScreen(pane, x, y)));
  const trace = (ring) => { ctx.beginPath(); for (const [x, y] of ring) ctx.lineTo(x, y); ctx.closePath(); };
  ctx.lineWidth = 1;
  corners.forEach((ring, hex) => {
    look.level[hex] = ease(look.level[hex], look.waiting[hex], 5, dt);
    trace(ring);
    const ink = inkFor(look.level[hex]);
    if (ink > 0.01) { ctx.fillStyle = `rgba(6,44,64,${ink})`; ctx.fill(); }
    ctx.strokeStyle = "rgba(20,27,30,.13)";
    ctx.stroke();
  });

  // A thick line runs wherever two neighbours are served by different stores, and around the outside.
  hexes.edges.forEach(({ beside: [one, other] }, i) => {
    const divides = other === undefined || side.areas[one].store !== side.areas[other].store;
    look.lines[i] = stillness.matches ? +divides : ease(look.lines[i], +divides, 6, dt);
  });
  for (const [width, colour] of [[6.5, "rgba(239,243,241,.8)"], [3.4, COLOUR.tar]]) {
    ctx.strokeStyle = colour;
    ctx.lineCap = "round";
    hexes.edges.forEach(({ a, b }, i) => {
      if (look.lines[i] < 0.03) return;
      ctx.lineWidth = width * look.lines[i];
      ctx.beginPath();
      ctx.moveTo(...toScreen(pane, ...a));
      ctx.lineTo(...toScreen(pane, ...b));
      ctx.stroke();
    });
  }
}

/** A line from the area that was clicked to the store that serves it. */
function drawTether(pane, side) {
  const pick = state.selection;
  if (pick?.type !== "hex" || pick.side !== pane.side) return;
  const middle = middleOf(data.hexagons[pick.hex]), store = data.stores[side.areas[pick.hex].store];
  ctx.beginPath(); ctx.moveTo(...toScreen(pane, middle.x, middle.y)); ctx.lineTo(...toScreen(pane, store.x, store.y));
  for (const [width, colour] of [[6, COLOUR.tar], [3, COLOUR.white]]) { ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke(); }
}

/** The order that the panel explains: its door, and the way to the store that got it. */
function drawExplained(pane, side) {
  const order = pane.side === OURS ? orderOnMap() : null;
  if (!order) return;
  const [x, y] = toScreen(pane, order.x, order.y), s = order.store ?? order.lastStore ?? order.why?.chosen ?? null;
  if (s !== null) {
    const way = findOrderRoute(order, s);
    ctx.beginPath();
    for (let i = 0; i < way.points.length; i += 2) ctx.lineTo(...toScreen(pane, way.points[i], way.points[i + 1]));
    ctx.setLineDash([3, 7]); ctx.lineCap = "round";
    for (const [width, colour] of [[7, COLOUR.tar], [3.5, COLOUR.white]]) { ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke(); }
    ctx.setLineDash([]);
  }
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 9, y - 15); ctx.arc(x, y - 19, 10, Math.PI * 0.82, Math.PI * 2.18); ctx.closePath();
  ctx.fillStyle = COLOUR.brake; ctx.fill(); ctx.strokeStyle = COLOUR.white; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y - 19, 3.6, 0, 7); ctx.fillStyle = COLOUR.white; ctx.fill();
}
let lastRoute = { key: "", route: null };
function findOrderRoute(order, s) {
  const key = `${order.x},${order.y},${s}`;
  if (lastRoute.key !== key) lastRoute = { key, route: findRoute(city, data.stores[s].x, data.stores[s].y, order.x, order.y) };
  return lastRoute.route;
}

// ------------------------------------------------ bikes

const routes = new WeakMap();             // every ride of the engine gets its streets once
function routeOf(leg) {
  if (!routes.has(leg)) routes.set(leg, findRoute(city, leg.x0, leg.y0, leg.x1, leg.y1));
  return routes.get(leg);
}

/** Where along its streets a bike is, from the engine's own progress. In rain that progress is slower, so the bike is too. */
function rideShare(leg) {
  const done = leg.done + (state.ahead * SETTINGS.stepMin) / rideMin(evening(), 1);
  return leg.km > 0 ? Math.min(1, done / leg.km) : 1;
}

/** Idle bikes stand side by side under their store, six in a row. */
function parkingPlace(pane, spot, place, size) {
  const row = Math.floor(place / 6), across = (place % 6) - 2.5, small = size * 0.74;
  return toCity(pane, spot.x + across * small * 0.56, spot.y + spot.r + small * (0.62 + row * 1.02));
}

function drawBikes(pane, side, look, spots, dt) {
  const size = bikeSize(camera.scale), lean = 0.13 * size, parkedAt = data.stores.map(() => 0);
  const method = side.method, pick = state.selection;
  const chosen = pick?.type === "bike" && pick.side === pane.side ? pick.rider : -1;
  side.riders.forEach((rider, i) => {
    const bike = look.bikes[i];
    const idle = rider.status === "idle", off = rider.status === "off";
    let x, y, angle = bike.angle;
    if (idle) {
      [x, y] = parkingPlace(pane, spots[rider.at], parkedAt[rider.at]++, size);
      angle = -Math.PI / 2;
    } else if (rider.leg) {
      const route = routeOf(rider.leg), km = rideShare(rider.leg) * route.km, reach = (0.3 * size) / camera.scale;
      ({ x, y } = placeOn(route, km));
      const behind = placeOn(route, Math.max(0, km - reach)), front = placeOn(route, Math.min(route.km, km + reach));
      const [dx, dy] = toTurned(front.x - behind.x, front.y - behind.y);
      if (dx || dy) angle = Math.atan2(dy, dx);
    } else ({ x, y } = rider);

    // Arriving or leaving is a short glide between the road and the parking place, never a jump.
    if (bike.parked !== null && bike.parked !== idle && bike.x !== null) { bike.dx = bike.x - x; bike.dy = bike.y - y; }
    const settle = stillness.matches ? 0 : Math.exp(-6 * dt);
    bike.dx *= settle; bike.dy *= settle;
    bike.parked = idle;
    bike.x = x + bike.dx; bike.y = y + bike.dy;
    const turn = Math.atan2(Math.sin(angle - bike.angle), Math.cos(angle - bike.angle));
    bike.angle += turn * (1 - Math.exp(-11 * dt));

    let [sx, sy] = toScreen(pane, bike.x, bike.y);
    if (!idle) { sx += Math.sin(bike.angle) * lean; sy -= Math.cos(bike.angle) * lean; }       // India drives on the left
    bike.sx = sx; bike.sy = sy;
    const faint = off ? 0.55 : 1, fade = chosen >= 0 && chosen !== i ? 0.28 : 1;      // the others step back while one trip is shown
    if (sx < pane.x - 40 || sx > pane.x + pane.w + 40 || sy < -40 || sy > pane.h + 40) return;

    if (wet > 0.02 && !idle && !off) {
      ctx.globalAlpha = 0.6 * wet * fade;
      ctx.drawImage(smears[method], sx - size * 0.28, sy, size * 0.56, size * 1.5);
      ctx.globalAlpha = 1;
    }
    const load = rider.stops.length, small = idle || off;
    const look2 = stamp({ method, full: load > 0, parked: small }, small ? size * 0.74 : size, screen.dpr);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.globalAlpha = faint * fade;
    ctx.rotate(bike.angle);
    ctx.drawImage(look2, -look2.width / 2 / screen.dpr, -look2.height / 2 / screen.dpr, look2.width / screen.dpr, look2.height / screen.dpr);
    ctx.restore();
    if (load) {
      ctx.globalAlpha = fade;
      ctx.fillStyle = COLOUR.tar;
      ctx.font = FONT(800, size * 0.36);
      ctx.fillText(load, sx + Math.cos(bike.angle) * BOX_OFFSET * size, sy + Math.sin(bike.angle) * BOX_OFFSET * size + size * 0.025);
      ctx.globalAlpha = 1;
    }
  });
}

// ------------------------------------------------ stores and their names

const storeSpots = (pane) => data.stores.map((s) => { const [x, y] = toScreen(pane, s.x, s.y); return { x, y, r: clamp(7 + camera.scale * 0.11, 10.5, 24) }; });

/** A store is a roof that fills with flood ink. Full to the top means 30 orders or more. */
function drawStores(pane, side, spots, seconds) {
  spots.forEach(({ x, y, r }, s) => {
    const waiting = waitingAt(side, s), closed = evening().closed[s];
    if (surgeRunning(evening().surges[s], evening().now)) {
      for (const k of stillness.matches ? [0.5] : [0, 0.5]) {
        const age = stillness.matches ? k : (seconds * 0.7 + k) % 1;
        ctx.strokeStyle = `rgba(11,58,80,${0.9 * (1 - age)})`;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, r * (1.2 + age * 1.9), 0, 7); ctx.stroke();
      }
    }
    if (wet > 0.02) { ctx.globalAlpha = 0.5 * wet; ctx.drawImage(smears.store, x - r, y + r * 0.6, r * 2, r * 3); ctx.globalAlpha = 1; }
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x - r, y - r, 2 * r, 2 * r, 4);
    ctx.fillStyle = closed ? "#aab5b7" : COLOUR.white;
    ctx.fill();
    ctx.clip();
    if (closed) {
      ctx.strokeStyle = "#76868a"; ctx.lineWidth = 1.5;
      for (let k = -r + 4; k < r; k += 5) { ctx.beginPath(); ctx.moveTo(x - r, y + k); ctx.lineTo(x + r, y + k); ctx.stroke(); }
      ctx.strokeStyle = COLOUR.brake; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke();
    } else {
      ctx.fillStyle = COLOUR.flood;
      const depth = 2 * r * Math.min(1, waiting / 30);
      ctx.fillRect(x - r, y + r - depth, 2 * r, depth);
    }
    ctx.restore();
    ctx.strokeStyle = COLOUR.tar; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.roundRect(x - r, y - r, 2 * r, 2 * r, 4); ctx.stroke();
    if (!closed || waiting) {
      ctx.font = FONT(700, r * 1.12);
      ctx.lineWidth = closed ? 6 : 3;
      ctx.strokeStyle = COLOUR.white;
      if (waiting && waiting < 26) ctx.strokeText(waiting, x, y + 1.5);
      ctx.fillStyle = waiting >= 26 ? COLOUR.white : COLOUR.tar;
      ctx.fillText(waiting, x, y + 1.5);
    }
    if (s === state.store) {                                          // brackets: the store the buttons act on
      const a = r + 5, c = r * 0.55;
      ctx.strokeStyle = COLOUR.tar; ctx.lineWidth = 3;
      ctx.beginPath();
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ctx.moveTo(x + i * a, y + j * (a - c)); ctx.lineTo(x + i * a, y + j * a); ctx.lineTo(x + i * (a - c), y + j * a); }
      ctx.stroke();
    }
  });
}

/** Panels on top of the map. Names keep clear of them. */
function covered() {
  return [...document.querySelectorAll(".zoom, .tag, .credit")].filter((n) => !n.hidden).map((n) => {
    const b = n.getBoundingClientRect(), { left, top } = canvas.getBoundingClientRect();
    return { x0: b.left - left - 3, y0: b.top - top - 3, x1: b.right - left + 3, y1: b.bottom - top + 3 };
  });
}
let panels = [];
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** Each name takes the free side of its store: above, right, left or below. It stays there while that side is free. */
function drawNames(pane, look, spots) {
  const size = screen.narrow ? 12 : 14, h = size + 5, bike = bikeSize(camera.scale) * 0.74;
  ctx.font = FONT(600, size);
  const taken = [], names = [];
  const firm = [...panels, ...spots.map(({ x, y, r }) => ({ x0: x - r, y0: y - r, x1: x + r, y1: y + r }))];      // a name may never touch these
  for (const { x, y, r } of spots) taken.push({ x0: x - r - 7, y0: y - r - 7, x1: x + r + 7, y1: y + r + 6 }, { x0: x - bike * 1.8, y0: y + r + 6, x1: x + bike * 1.8, y1: y + r + bike * 1.2 });
  const order = data.stores.map((_, s) => s).sort((a, b) => (b === state.store) - (a === state.store));      // the chosen store picks first
  order.forEach((s) => {
    const store = data.stores[s], { x, y, r } = spots[s], text = screen.narrow || camera.scale < 50 ? store.name.replace(/ \((\w)\w+\)/, " $1") : store.name;
    const w = ctx.measureText(text).width + 12;
    const boxes = [[x - w / 2, y - r - 10 - h], [x + r + 9, y - h / 2], [x - r - 9 - w, y - h / 2], [x - w / 2, y + r + bike * 1.25],
      [x + r - 4, y - r - 10 - h], [x - r + 4 - w, y - r - 10 - h]].map(([a, b]) => ({ x0: a, y0: b, x1: a + w, y1: b + h }));
    const cost = boxes.map((box, i) => {
      const outside = Math.max(0, pane.x + 4 - box.x0) + Math.max(0, box.x1 - pane.x - pane.w + 4) + Math.max(0, 4 - box.y0);
      const touches = [...firm, ...names].reduce((sum, t) => sum + overlap(box, t), 0);
      return taken.reduce((sum, t) => sum + overlap(box, t), 0) + (touches ? 5000 + touches : 0) + outside * 40 + i * 3 - (i === look.labels[s] ? 14 : 0);
    });
    const best = cost.indexOf(Math.min(...cost));
    look.labels[s] = best;
    const box = boxes[best], chosen = s === state.store;
    if (screen.narrow && !chosen && (box.x0 < pane.x || box.x1 > pane.x + pane.w)) return;                       // half a name helps nobody
    if (x < pane.x - 10 || x > pane.x + pane.w + 10 || y < 0 || y > pane.h || cost[best] >= 5000) return;      // better no name than two on top of each other
    names.push(box);
    ctx.fillStyle = chosen ? COLOUR.tar : COLOUR.white;
    ctx.beginPath(); ctx.roundRect(box.x0, box.y0, w, h, 3); ctx.fill();
    ctx.strokeStyle = COLOUR.tar; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = chosen ? COLOUR.white : COLOUR.tar;
    ctx.fillText(text, box.x0 + w / 2, box.y0 + h / 2 + 1.5);
  });
  return names;
}

// ------------------------------------------------ the chosen bike's trip

/** The rider whose trip is shown on this map, if there is one on the road. */
function ridingPick(pane, side) {
  const pick = state.selection;
  if (pick?.type !== "bike" || pick.side !== pane.side) return null;
  const rider = side.riders[pick.rider];
  return rider.status === "idle" || rider.status === "off" ? null : rider;
}

function drawTripLines(pane, side) {
  const rider = ridingPick(pane, side), pick = state.selection;
  if (!rider) return;
  const { stops, store } = arrivalTimes(evening(), side, rider);
  const line = (points, dashed) => {
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 2) ctx.lineTo(...toScreen(pane, points[i], points[i + 1]));
    for (const [width, colour] of [[8, COLOUR.tar], [4, side.method === "engine" ? COLOUR.taxi : COLOUR.white]]) {
      ctx.setLineDash(dashed ? [10, 9] : []);
      ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke();
    }
    ctx.setLineDash([]);
  };
  if (rider.leg) {
    const route = routeOf(rider.leg), done = rideShare(rider.leg) * route.km, from = placeOn(route, done), rest = [from.x, from.y];
    for (let i = 0; i < route.at.length; i++) if (route.at[i] > done) rest.push(route.points[2 * i], route.points[2 * i + 1]);
    line(rest, !stops.length);
  }
  // Rides that have not started yet are looked up once and kept until the trip changes.
  const key = `${rider.trip?.leftAt ?? ""}/${stops.length}/${store}`;
  if (pick.key !== key) {
    const places = [...stops, ...(stops.length ? [data.stores[store]] : [])];
    pick.key = key;
    pick.later = places.slice(1).map((to, i) => findRoute(city, places[i].x, places[i].y, to.x, to.y));
  }
  pick.later.forEach((route, i) => line(route.points, i === pick.later.length - 1));
}

/** Numbered stops with their arrival times, and when the bike is back at a store. */
function drawTripTimes(pane, side, spots, names) {
  const pick = state.selection;
  if (pick?.type === "bike" && pick.side === pane.side) {
    const bike = looks[pick.side].bikes[pick.rider];
    ctx.strokeStyle = COLOUR.tar; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(bike.sx, bike.sy, bikeSize(camera.scale) * 0.72, 0, 7); ctx.stroke();
  }
  const rider = ridingPick(pane, side);
  if (!rider) return;
  const { stops, store, backAt } = arrivalTimes(evening(), side, rider);
  const { sx, sy } = looks[pick.side].bikes[pick.rider], ring = bikeSize(camera.scale) * 0.8;
  const taken = [...panels, ...names, { x0: sx - ring, y0: sy - ring, x1: sx + ring, y1: sy + ring }, ...spots.map(({ x, y, r }) => ({ x0: x - r, y0: y - r, x1: x + r, y1: y + r }))];
  const plate = (x, y, number, at) => {
    const time = clockText(at), h = 22;
    ctx.font = FONT(700, 15);
    const w = ctx.measureText(time).width + (number ? 34 : 16);
    const boxes = [[x - 11, y - 11], [x + 11 - w, y - 11], [x - w / 2, y - 34], [x - w / 2, y + 14], [x + 14, y - 34], [x + 14, y + 14], [x - 14 - w, y + 14], [x - 14 - w, y - 34], [x + 34, y + 14], [x - w - 34, y + 14]].map(([a, b]) => ({ x0: a, y0: b, x1: a + w, y1: b + h }));
    const cost = boxes.map((box, i) => taken.reduce((sum, t) => sum + overlap(box, t), 0) + i);
    const box = boxes[cost.indexOf(Math.min(...cost))];
    taken.push(box);
    ctx.fillStyle = COLOUR.tar;
    ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.roundRect(box.x0, box.y0, w, h, 11); ctx.fill();
    if (number) {
      ctx.fillStyle = side.method === "engine" ? COLOUR.taxi : COLOUR.white;
      ctx.beginPath(); ctx.arc(box.x0 + 11, box.y0 + 11, 9, 0, 7); ctx.fill();
      ctx.fillStyle = COLOUR.tar;
      ctx.fillText(number, box.x0 + 11, box.y0 + 12.5);
    }
    ctx.fillStyle = COLOUR.white;
    ctx.fillText(time, box.x0 + (number ? 22 : 0) + (w - (number ? 28 : 0)) / 2, box.y0 + 12.5);
  };
  stops.forEach((stop, i) => plate(...toScreen(pane, stop.x, stop.y), i + 1, stop.at));
  const home = spots[store];
  plate(home.x, home.y - home.r - 4, "", backAt);
}

// ------------------------------------------------ one frame

function draw(dt, seconds) {
  ctx.setTransform(screen.dpr, 0, 0, screen.dpr, 0, 0);
  for (const pane of panes()) {
    const side = evening().sides[pane.side], look = looks[pane.side], spots = storeSpots(pane);
    pane.spots = spots;
    ctx.save();
    ctx.beginPath(); ctx.rect(pane.x, 0, pane.w, pane.h); ctx.clip();
    drawGround(pane);
    drawHexagons(pane, side, look, dt);
    drawTether(pane, side);
    const pick = state.selection;
    if (pick?.type === "hex" && pick.side === pane.side) {
      ctx.beginPath();
      for (const [x, y] of hexes.shapes[pick.hex]) ctx.lineTo(...toScreen(pane, x, y));
      ctx.closePath();
      ctx.strokeStyle = COLOUR.white; ctx.lineWidth = 7; ctx.stroke();
      ctx.strokeStyle = COLOUR.brake; ctx.lineWidth = 3; ctx.stroke();
    }
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    drawTripLines(pane, side);
    drawBikes(pane, side, look, spots, dt);
    drawStores(pane, side, spots, seconds);              // bikes ride in under the roof
    drawTripTimes(pane, side, spots, drawNames(pane, look, spots));
    drawExplained(pane, side);
    ctx.restore();
  }
  if (split > 0.001) { ctx.fillStyle = COLOUR.tar; ctx.fillRect((screen.w / 2) * split - 2, 0, 4, screen.h); }
  if (wet > 0.02 && !stillness.matches) drawRain(ctx, screen.w, screen.h, seconds, wet);
}

// ===================================================================== 4. the panel

const nearby = () => data.stores.map((_, s) => s).filter((s) => s !== state.store && distance(data.stores[s], data.stores[state.store]) < NEARBY_KM);
const people = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One plain sentence about what the visitor sees now. Every number in it is read from the simulation. */
function whatHappens() {
  const world = evening(), [today, ours] = world.sides, busy = state.store, name = nameOf(busy);
  if (isOver()) return "The evening is over. Press the round arrow to start again.";
  const trip = state.selection?.type === "bike" && world.sides[state.selection.side].riders[state.selection.rider].trip;
  if (trip) return "The marked line is this rider's trip. The times show when each order arrives.";
  if (world.closed.every(Boolean)) return "All stores are closed, so nothing moves.";
  const queue = [waitingAt(today, busy), waitingAt(ours, busy)];
  if (!isBusy() && Math.max(...queue) < 12) return world.rain ? "Heavy rain. Rides take longer and some riders stop." : "A normal evening. Every store keeps up.";
  const start = isBusy() ? "" : "The surge is over. ";
  if (world.closed[busy] && isBusy()) return `${name} is closed, and many people near it still order.`;
  if (state.view === "both") return isBusy() ? `Too many people order from ${name} at once.` : "The surge is over. The queue is not.";
  if (state.view === "without") {
    const idle = nearby().reduce((n, s) => n + today.riders.filter((r) => r.status === "idle" && r.at === s).length, 0);
    return `${start}${people(queue[0], "order")} ${queue[0] === 1 ? "waits" : "wait"} at ${name}. ${people(idle, "rider")} nearby ${idle === 1 ? "has" : "have"} nothing to do.`;
  }
  const moved = ours.areas.filter((a) => a.from === busy && a.store !== busy).length, helpers = ours.riders.filter((r) => r.base === busy && r.home !== busy && r.status !== "off").length;
  const help = helpers ? `${people(helpers, "rider")} came to help.` : moved ? `Other stores took over ${people(moved, "area")}.` : "";
  return `${start}${people(queue[1], "order")} ${queue[1] === 1 ? "waits" : "wait"} at ${name}. ${help}`;
}

/** Why this rider goes there. The engine keeps its reason for a store with each order. */
function whyThisTrip(side, rider) {
  const { from, orders } = rider.trip, near = (o) => evening().storesNear[o.hex][0], carried = orders.map((id) => side.orders[id]);
  const other = carried.find((o) => near(o) !== from), start = nameOf(from);
  const helper = rider.home !== from ? `This rider normally works at ${nameOf(rider.home)} and came to help at ${start}. ` : "";
  if (!other) return `${helper || `A normal delivery. The rider works at ${start}. `}${carried.length === 1 ? "The customer lives" : "The customers live"} in the ${start} area.`;
  const usual = nameOf(near(other)), factor = other.why?.factor;
  const because = { closed: `${usual} is closed`, stock: `${usual} did not have an item`, spoils: `${usual} is too far for frozen food`, faster: `${usual} was busy and would take longer` }[factor] ?? `${usual} had too many orders`;
  return `${helper}The customer lives near ${usual}, so the rider goes there. But the order was packed at ${start}, because ${because}.`;
}

/** Two or three sentences that explain the picture on the map, in the order in which people ask. */
function whyItHappens() {
  const world = evening(), ours = world.sides[OURS], busy = state.store, name = nameOf(busy), surge = world.surges[busy];
  if (state.selection?.type === "bike") {
    const side = world.sides[state.selection.side], rider = side.riders[state.selection.rider];
    if (rider.trip) return whyThisTrip(side, rider);
  }
  const queue = Math.max(waitingAt(world.sides[NEAREST], busy), waitingAt(ours, busy));
  if (world.closed[busy] && !world.closed.every(Boolean) && queue < 12 && !(state.view === "both" && surge)) return `${name} is closed, so its orders go to the open stores nearby. That is why riders from other stores ride to customers near ${name}.`;
  if (!surge || (!isBusy() && queue < 12)) return state.view === "both" ? "Both maps show the same evening with the same orders. The number on a store is how many orders wait there. The small bikes below it are riders with nothing to do." : "The thick black borders show which streets each store delivers to. The number on a store is how many orders wait there. The small bikes below it are riders with nothing to do.";
  if (state.view === "without") return `Every order goes to its nearest store, even when that store is full. ${name} has ${data.stores[busy].pickers} people packing and ${data.stores[busy].riders.length} riders, so the queue gets longer. The other stores do not help.`;

  const taken = ours.orders.filter((o) => o.placedAt >= surge.start && world.storesNear[o.hex][0] === busy && (o.store ?? busy) !== busy);
  const helpers = ours.riders.filter((r) => r.base === busy && r.home !== busy && r.status !== "off");
  const names = (list) => list.map(nameOf).join(", ").replace(/, ([^,]+)$/, " and $1");
  const top = [...new Set(taken.map((o) => o.store))].sort((a, b) => distance(data.stores[a], data.stores[busy]) - distance(data.stores[b], data.stores[busy]));      // nearest first, so the names keep their order
  if (!taken.length && !helpers.length) {
    if (!state.ideas.shift && !state.ideas.borrow) return `Sharing orders and sharing riders are switched off, so ${name} works alone.`;
    return ours.alarms[busy] ? `APP_NAME has noticed that ${name} gets too many orders. It now looks for stores nearby that have time.` : `APP_NAME counts the orders of the last ${data.detector.windowMin} minutes at each store. It has not seen anything unusual yet.`;
  }
  if (state.view === "both" && taken.length && world.closed[busy]) return `Left: every order goes to the nearest open store, so one store gets nearly all of them. Right: ${screen.narrow ? people(top.length, "store") : names(top)} shared ${people(taken.length, "order")}, and riders move to where the bags are.`;
  if (state.view === "both" && taken.length) {
    const more = helpers.length ? ` ${people(helpers.length, "rider")} also moved to the ${name} store to help.` : "";
    return `Left: ${name} works alone, so the queue gets long. Right: ${screen.narrow ? people(top.length, "store") + " nearby" : names(top)} took over ${people(taken.length, "order")}, so their riders go to customers near ${name}.${more}`;
  }
  const packing = taken.length ? `${name} ${world.closed[busy] ? "is closed" : isBusy() ? "has too many orders" : "had too many orders"}, so ${names(top)} took over ${people(taken.length, "order")}. Their riders go to ${name} because the customers live there. ` : "";
  const moving = helpers.length ? `${people(helpers.length, "rider")} from ${names([...new Set(helpers.map((r) => r.home))])} also moved to the ${name} store to help.` : "";
  return packing + moving;
}

const share = (v) => (v === null ? "-" : `${Math.floor(v * 100)}%`);

/**
 * Minutes until an order placed now would arrive: the engine's own estimate for every area whose nearest
 * store is the busy one, from the store that serves the area now. Areas with more orders count more.
 */
function arrivesIn(side) {
  let sum = 0, weight = 0;
  data.hexagons.forEach(({ perDay }, hex) => {
    if (evening().storesNear[hex][0] !== state.store) return;
    const open = estimateArea(evening(), side, hex).filter((o) => !o.out), offer = open.find((o) => o.store === side.areas[hex].store) ?? open[0];
    if (offer) { sum += offer.eta * perDay; weight += perDay; }
  });
  return weight ? sum / weight : null;
}
/** Customers give up after 30 minutes, so a longer wait has no exact number. */
const minutes = (v) => (v === null ? "-" : v > SETTINGS.cancelMin ? `${SETTINGS.cancelMin}+` : `${Math.round(v)}`);

/** Every way in which the engine can lose an order. */
const LOST_WORDS = [["cancelled", "cancelled"], ["stock", "out of stock"], ["closed", "no open store"], ["turnedAway", "refused early"]];
function showNumbers() {
  evening().sides.forEach((side, i) => {
    const score = scoreSide(evening(), side), column = i === OURS ? "ours" : "today";
    setText($(`${column}-waiting`), countWaiting(side));
    setText($(`${column}-arrives`), minutes(arrivesIn(side)));
    // Only orders that are at least 15 minutes old: by then each one is on time or not, so both sides are judged on the same orders.
    const old = scoreSide(evening(), side, { to: evening().now - SETTINGS.targetMin }), early = !(sinceSurge() >= SETTINGS.targetMin) || old.placed < ENOUGH;
    setText($(`${column}-time`), early ? "Too\u00a0early to\u00a0say" : share(old.onTime / old.placed));
    $(`${column}-time`).classList.toggle("early", early);
    setText($(`${column}-lost`), score.lostTotal);
    setText($(`${column}-idle`), score.idleRiders);
  });
  const parts = evening().sides.map((side) => LOST_WORDS.flatMap(([key, words]) => { const n = scoreSide(evening(), side).lost[key]; return n ? [`${n} ${words}`] : []; }).join(", ") || "none");
  $("lost-parts").hidden = parts.every((text) => text === "none");
  setText($("lost-parts"), `Lost without: ${parts[NEAREST]}. Lost with: ${parts[OURS]}.${/refused/.test(parts[OURS]) ? ` Refused early means that the best estimate was over ${SETTINGS.engine.turnAwayMin} minutes.` : ""}`);
}

/** Brings every switch, number and word in line with the simulation. */
let lastNumbers = 0;
function refresh() {
  const world = evening(), busy = isBusy(), name = nameOf(state.store);
  setText($("clock"), clockText(world.now));
  for (const node of document.querySelectorAll(".wait-name")) setText(node, world.closed[state.store] ? " in all stores" : ` at ${name}`);
  for (const button of document.querySelectorAll("#situations button")) button.setAttribute("aria-pressed", !state.changed && button.dataset.key === state.scenario.key);
  setText($("near-name"), name);
  setText($("now"), whatHappens());
  setText($("why"), whyItHappens());
  setText($("surge"), busy ? "Stop the surge" : "Start the surge");
  $("surge").setAttribute("aria-pressed", busy);
  $("surge").disabled = isOver();
  setText($("size-text"), `${$("size").value} times`);
  setText($("closed-text"), `Close ${name}`);
  setText($("rain"), world.rain ? "Stop the rain" : "Heavy rain");
  $("rain").setAttribute("aria-pressed", world.rain);
  $("rain").disabled = isOver();
  $("closed").checked = world.closed[state.store];
  for (const idea of Object.keys(state.ideas)) $(idea).checked = state.ideas[idea];
  $("store").value = state.store;
  // The next thing to do is marked, until it is done.
  $("do-view").classList.toggle("next", state.view === "without" && busy && waitingAt(world.sides[NEAREST], state.store) > 25);
  $("do-compare").classList.toggle("next", state.view !== "without" && busy);
  $("play").classList.toggle("paused", !state.playing);
  $("play").disabled = isOver();
  $("play").setAttribute("aria-label", state.playing ? "Pause" : "Play");
  if (performance.now() - lastNumbers > 900) { lastNumbers = performance.now(); showNumbers(); }        // calm enough to read
  refreshDesk();
  showPopup();
}

function setView(view) {
  state.view = view;
  for (const input of document.querySelectorAll('input[name="view"]')) input.checked = input.value === view;
  if (state.selection && !(view === "both" || state.selection.side === (view === "with" ? OURS : NEAREST))) state.selection = null;
  $("tag-left").hidden = view !== "both";
  setText($("tag-word"), view === "without" ? "without" : "with");
  $("tag-main").classList.toggle("ours", view !== "without");
  $("tag-main").classList.toggle("right", view === "both");
  panels = covered();
  moveCamera(wholeView());
  refresh();
}

const press = {
  surge() {
    if (isBusy()) change({ type: "surgeStop", store: state.store });
    else change({ type: "surge", store: state.store, size: +$("size").value });
    moveCamera(wholeView());
  },
  rain: () => change({ type: "rain", on: !evening().rain }),
  play() { state.playing = !state.playing; refresh(); },
  speed() {
    state.speed = SPEEDS[(SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length];
    setText($("speed"), `${state.speed}×`);
    $("speed").setAttribute("aria-label", `Speed: ${state.speed} minutes each second`);
  },
  restart() { state.playing = true; startEvening(); lastNumbers = 0; moveCamera(wholeView()); refresh(); },      // the same situation from its start, with the switches as they are
};
const flip = {
  closed: (closed) => change({ type: "closed", store: state.store, closed }),
  ...Object.fromEntries(Object.keys(state.ideas).map((idea) => [idea, (on) => { state.ideas[idea] = on; change({ type: "switches", ...plan() }); }])),
};

// ===================================================================== 5. asking the map

function paneAt(x) { return panes().find((p) => x >= p.x && x < p.x + p.w) ?? panes()[0]; }

/** The bike, store or hexagon under the pointer, in that order. */
function thingAt(sx, sy) {
  const pane = paneAt(sx), look = looks[pane.side], reach = Math.max(17, bikeSize(camera.scale) * 0.5);
  let rider = -1, nearest = reach;
  look.bikes.forEach((b, i) => { const d = Math.hypot(b.sx - sx, b.sy - sy); if (d < nearest) { rider = i; nearest = d; } });
  const spots = storeSpots(pane), store = spots.findIndex((s) => Math.abs(s.x - sx) < s.r + 3 && Math.abs(s.y - sy) < s.r + 3);
  if (store >= 0) return { type: "store", store, side: pane.side };
  if (rider >= 0) return { type: "bike", rider, side: pane.side };
  const hex = hexagonAt(hexes.shapes, ...toCity(pane, sx, sy));
  return hex >= 0 ? { type: "hex", hex, side: pane.side } : null;
}

function select(thing) {
  state.selection = thing;
  if (thing?.type === "store") state.store = thing.store;
  refresh();
}

/** Which store serves this area, what each nearby store could offer, and why this one was chosen. */
function explainArea({ hex, side: i }) {
  const side = evening().sides[i], area = side.areas[hex], name = (s) => data.stores[s].name;
  // The engine keeps its reasons with each order. The newest order that went to this area's store explains it.
  const last = side.orders.findLast((o) => o.hex === hex && o.store === area.store && o.why?.options && evening().now - o.placedAt < data.detector.windowMin);
  if (!last) {
    const tooFar = i === OURS && state.ideas.shift && distance(middleOf(data.hexagons[hex]), data.stores[area.store]) > SETTINGS.engine.maxStoreKm;
    const reason = tooFar ? `There is no open store within ${SETTINGS.engine.maxStoreKm} km.` : evening().storesNear[hex][0] === area.store ? "This is the nearest store." : "This is the nearest open store.";
    return { options: estimateArea(evening(), side, hex), store: area.store, reason };
  }
  const { options, factor } = last.why, first = options[0], took = options.find((o) => o.store === area.store);
  const reasons = {
    nearest: () => "This is the nearest store.",
    faster: () => `${Math.round(first.eta - took.eta)} minutes faster than ${name(first.store)}.`,
    spare: () => `Arrives on time, and takes work off ${name(first.store)}.`,
    leastHarm: () => "Late from every store. This one delays others the least.",
    stock: () => `${name(first.store)} is out of an item.`,
    closed: () => `${name(first.store)} is closed.`,
    spoils: () => `Too far from ${name(first.store)} for frozen food.`,
  };
  return { options, store: area.store, reason: (reasons[factor] ?? reasons.nearest)(), at: last.placedAt };
}

function popupContent(pick) {
  const side = evening().sides[pick.side];
  const count = (n, words) => el("p", { className: "count" }, el("b", { textContent: n }), words), waiting = (n) => count(n, n === 1 ? "order waiting" : "orders waiting");
  if (pick.type === "hex") {
    const { options, store, reason } = explainArea(pick);
    const most = screen.narrow ? 3 : 5;
    const rows = options.filter((o, i) => i < most || o.store === store).map((o) => {
      const time = o.out === "closed" ? "closed" : o.out === "stock" ? "no stock" : o.eta > SETTINGS.cancelMin ? `${SETTINGS.cancelMin}+ min` : `${Math.round(o.eta)} min`;
      const row = el("tr", { className: o.store === store ? "chosen" : "" }, el("td", { textContent: data.stores[o.store].name }), el("td", { textContent: time }));
      if (o.store === store) row.setAttribute("aria-current", "true");
      return row;
    });
    return [data.areaNames[pick.hex] && el("h2", { textContent: data.areaNames[pick.hex] }), waiting(looks[pick.side].waiting[pick.hex]), el("p", { textContent: "Delivery time from each store:" }), el("table", {}, ...rows), el("p", { className: "why", textContent: reason })];
  }
  if (pick.type === "store") {
    const inStore = side.riders.filter((r) => r.status === "idle" && r.at === pick.store).length, based = side.riders.filter((r) => r.base === pick.store && r.status !== "off").length;
    return [el("h2", { textContent: data.stores[pick.store].name }), waiting(waitingAt(side, pick.store)), count(`${inStore} of ${based}`, "riders free")];
  }
  const rider = side.riders[pick.rider];
  if (rider.status === "idle") { const free = Math.floor(evening().now - rider.idleSince); return [count(free, free === 1 ? "minute without work" : "minutes without work")]; }
  if (rider.status === "off") return [el("h2", { textContent: "Stopped for rain" })];
  return null;                            // a bike on the road shows its trip on the map instead
}

function showPopup() {
  const content = state.selection && popupContent(state.selection);
  $("popup").hidden = !content;
  if (content) $("popup").replaceChildren(...content.filter(Boolean));
  placePopup();
}

function placePopup() {
  const pick = state.selection, box = $("popup");
  if (!pick || box.hidden) return;
  const pane = panes().find((p) => p.side === pick.side);
  if (!pane) return;
  if (screen.narrow) {                    // a phone has no room beside the area, so the numbers sit at the bottom
    box.style.transform = `translate(6px, ${screen.h - box.offsetHeight - 42}px)`;
    box.style.bottom = "auto";
    return;
  }
  let x, y, gap;
  if (pick.type === "hex") { const m = middleOf(data.hexagons[pick.hex]); [x, y] = toScreen(pane, m.x, m.y); gap = camera.scale * 0.55; }
  else if (pick.type === "store") { ({ x, y } = storeSpots(pane)[pick.store]); gap = 34; }
  else { ({ sx: x, sy: y } = looks[pick.side].bikes[pick.rider]); gap = 26; }
  const w = box.offsetWidth, h = box.offsetHeight, room = pane;
  let left = x + gap + 8;
  if (left + w > room.x + room.w - 54) left = x - gap - 8 - w;
  if (left < room.x + 6) { left = clamp(x - w / 2, room.x + 6, room.x + room.w - w - 6); y = y + gap + h / 2 > screen.h - 8 ? y - gap - h / 2 - 6 : y + gap + h / 2 + 6; }
  const top = Math.min(Math.max(y - h / 2, 76), screen.h - h - 30);                    // below the two large counters
  box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  box.style.bottom = "auto";
}

// ------------------------------------------------ mouse, touch and keyboard

const fingers = new Map();
let travelled = 0;

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (fingers.size === 1) travelled = 0;
});
canvas.addEventListener("pointermove", (e) => {
  const before = fingers.get(e.pointerId);
  if (!before) { if (e.pointerType === "mouse") canvas.classList.toggle("over", !!thingAt(e.offsetX, e.offsetY)); return; }
  const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
  const dx = e.offsetX - before.x, dy = e.offsetY - before.y;
  travelled += Math.hypot(dx, dy);
  if (other) {
    const spread = (p) => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y)), now = { x: e.offsetX, y: e.offsetY };
    zoomAt(paneAt(other.x), (now.x + other.x) / 2, (now.y + other.y) / 2, spread(now) / spread(before));
    travelled += 10;                      // a pinch is never a click
  } else if (travelled > 5) { canvas.classList.add("dragging"); drag(dx, dy); }
  fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
});
const lift = (e) => {
  if (!fingers.delete(e.pointerId)) return;
  canvas.classList.remove("dragging");
  if (e.type === "pointerup" && travelled <= 5 && !fingers.size) select(thingAt(e.offsetX, e.offsetY));
};
canvas.addEventListener("pointerup", lift);
canvas.addEventListener("pointercancel", lift);
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  zoomAt(paneAt(e.offsetX), e.offsetX, e.offsetY, Math.exp(-clamp(e.deltaY * (e.deltaMode ? 24 : 1), -240, 240) * 0.0016));
}, { passive: false });

const zoomMiddle = (factor) => { const pane = panes().at(-1); zoomAt(pane, pane.x + pane.w / 2, pane.h / 2, factor); };

/** Next bike on the road, or next busiest area, for people without a mouse. */
function stepThrough(type) {
  const shown = panes().at(-1).side, side = evening().sides[shown], look = looks[shown], now = state.selection;
  const list = type === "bike" ? side.riders.flatMap((r, i) => (r.trip ? [i] : []))
    : [...look.waiting.keys()].filter((h) => look.waiting[h] > 0 || side.areas[h].from !== null).sort((a, b) => look.waiting[b] - look.waiting[a] || a - b);
  if (!list.length) return;
  const at = now?.type === type ? list.indexOf(now.rider ?? now.hex) : -1, next = list[(at + 1) % list.length];
  select(type === "bike" ? { type, rider: next, side: shown } : { type, hex: next, side: shown });
}

const KEYS = {
  ArrowLeft: () => drag(70, 0), ArrowRight: () => drag(-70, 0), ArrowUp: () => drag(0, 70), ArrowDown: () => drag(0, -70),
  "+": () => zoomMiddle(1.35), "=": () => zoomMiddle(1.35), "-": () => zoomMiddle(1 / 1.35), 0: () => moveCamera(wholeView()),
  b: () => stepThrough("bike"), a: () => stepThrough("hex"), " ": () => press.play(),
};
canvas.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !KEYS[e.key]) return;
  e.preventDefault();
  KEYS[e.key]();
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape") select(null);
});

// ===================================================================== 6. the main loop

let live = false, lastFrame = 0, lastRefresh = 0;
let weatherClock = 0;                     // rain hangs in the air while the evening is paused

function frame(now) {
  if (!live) return;                      // nothing runs while another page is open
  const dt = clamp((now - lastFrame) / 1000, 0, 0.1);
  lastFrame = now;
  advance(dt);
  stepCamera(dt);
  if (!isStopped()) weatherClock += dt;
  draw(dt, weatherClock);
  const { sides } = evening();
  const waiting = (side) => (evening().closed[state.store] ? countWaiting(side) : waitingAt(side, state.store));
  setText($("wait-left"), waiting(sides[NEAREST]));          // at the same moment as the numbers on the map
  setText($("wait-main"), waiting(sides[state.view === "without" ? NEAREST : OURS]));
  placePopup();
  if (now - lastRefresh > 200) { lastRefresh = now; refresh(); }
  requestAnimationFrame(frame);
}

/** Starts the map when its page opens, and stops it when the visitor goes to another page. A key starts that situation. */
export function showLive(on, key = null) {
  const start = on && key && (key !== state.scenario.key || state.changed || !live);
  if (start) startSituation(key);
  if (on === live) { if (start) { moveCamera(wholeView()); refresh(); } return; }
  live = on;
  if (!on) return;
  if (!state.world) startEvening();
  measure();
  moveCamera(wholeView(), 0);
  panels = covered();
  refresh();
  lastFrame = performance.now();
  if (document.fonts.check(FONT(700, 15))) draw(0, weatherClock);          // so the map is there at once
  // The first frame waits for the embedded font, so no name is measured in the wrong one.
  document.fonts.load(FONT(700, 15), "0").then(() => requestAnimationFrame(frame));
}

export function buildLive() {
  let held = false;                       // the what-if stops the evening for a moment, and only then starts it again
  buildDesk({
    world: evening, ours: OURS, feed: () => state.feed, store: () => state.store, sharing: () => state.ideas.shift, fullEngine: () => plan().auto,
    wait() { held = state.playing; state.playing = false; refresh(); },
    goOn() { if (held && !state.playing) state.playing = true; held = false; refresh(); },
  });
  $("situations").append(...SCENARIOS.map(({ key, name, text }) => {
    const button = el("button", { type: "button", textContent: name, title: text });
    button.dataset.key = key;
    button.addEventListener("click", () => {
      startSituation(key);
      moveCamera(wholeView());
      refresh();
      history.replaceState(null, "", `#live/${key}`);          // so a reload shows the same situation
    });
    return button;
  }));
  data.stores.forEach((s, i) => $("store").append(el("option", { value: i, textContent: s.name })));
  $("store").addEventListener("change", (e) => { state.store = +e.target.value; moveCamera(wholeView()); refresh(); });
  $("size").addEventListener("input", refresh);
  for (const [id, action] of Object.entries(press)) $(id).addEventListener("click", action);
  for (const [id, action] of Object.entries(flip)) $(id).addEventListener("change", (e) => action(e.target.checked));
  for (const input of document.querySelectorAll('input[name="view"]')) input.addEventListener("change", () => setView(input.value));
  $("zoom-in").addEventListener("click", () => zoomMiddle(1.5));
  $("zoom-out").addEventListener("click", () => zoomMiddle(1 / 1.5));
  $("fit").addEventListener("click", () => moveCamera(wholeView()));
  // The map changes size with the window, and when the text above it needs another line.
  // A small change keeps the view that the visitor has chosen.
  new ResizeObserver(() => {
    if (!live) return;
    const { w, h } = screen;
    measure();
    if (w !== screen.w || Math.abs(h - screen.h) > 60) moveCamera(wholeView(), 0);
    panels = covered();
  }).observe(canvas.parentElement);
}
