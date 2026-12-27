/*
 * app.js: the page. It runs the engine, draws what the engine did, and passes on what people press.
 * Nothing here decides anything about an order or a rider.
 *
 *   1  the evening        starting, stepping and changing the simulation
 *   2  the camera         one camera, shared by both maps
 *   3  drawing the map    hexagons, boundaries, stores, bikes, rain
 *   4  the dashboard      scores, stages, status line, switches
 *   5  asking the map     clicking a hexagon, a store or a bike
 *   6  the demo           plays the story once if nobody touches anything
 *   7  the main loop
 */
import {
  applyEvent, arrivalTimes, clockText, countWaiting, createWorld, distance, estimateArea, middleOf, rideMin, scoreSide, SETTINGS,
  stepWorld, surgeRunning, waitingAt,
} from "./engine.js";
import { buildCity, buildHexagons, drawCity, findRoute, hexagonAt, landColour, placeOn } from "./city.js";
import { bikeSize, BOX_OFFSET, COLOUR, createSmear, createStamps, drawRain } from "./art.js";

const $ = (id) => document.getElementById(id);
const read = (id) => JSON.parse($(id).textContent);
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
/** Moves a value towards its goal at the same pace on slow and fast screens. */
const ease = (value, goal, perSecond, dt) => goal + (value - goal) * Math.exp(-perSecond * dt);

const data = read("web-data"), map = read("map-data");
data.areaNames = map.areaNames;           // so the engine's activity log can name real places
const city = buildCity(map);
const hexes = buildHexagons(data.hexagons);
const stillness = matchMedia("(prefers-reduced-motion: reduce)");
const FONT = (weight, size, stretch = "condensed") => `${weight} ${stretch} ${size}px "Anek Latin", sans-serif`;

const SEED = 1, OPENING_MIN = 12, SPEEDS = [1, 2, 4];
const LAST_MIN = SETTINGS.endClock - SETTINGS.startClock;
const NEAREST = 0, OURS = 1;              // the two sides of every world on this page

// ===================================================================== 1. the evening

const state = {
  world: null, playing: true, speed: 1, ahead: 0,     // ahead: part of the next step already shown, 0 to 1
  store: data.stores.findIndex((s) => s.name === "Chembur"),
  switches: { group: false, borrow: false, shift: false, auto: false },
  compare: false, selection: null,
};
let looks = [];                           // what the eye has seen so far on each side: fading colours, bike positions

function startEvening() {
  state.world = createWorld(data, { seed: SEED, methods: ["nearest", "engine"], plan: { ...state.switches } });
  state.ahead = 0;
  state.selection = null;
  looks = state.world.sides.map(newLook);
  while (state.world.now < OPENING_MIN) stepWorld(state.world);      // open on a working evening, not on an empty one
  looks.forEach((look, i) => { countOrders(i); look.level.set(look.waiting); });
}

const evening = () => state.world;
const isOver = () => evening().now >= LAST_MIN - 1e-6;

function change(event) {
  applyEvent(evening(), event);
  refresh();
}

function advance(seconds) {
  if (!state.playing || isOver()) return;
  state.ahead += (seconds * state.speed) / SETTINGS.stepMin;
  for (let n = 0; state.ahead >= 1 && n < 8 && !isOver(); n++) {
    stepWorld(evening());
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
const screen = { w: 0, h: 0, dpr: 1, narrow: false };                // h ends where the dashboard starts
const camera = { x: 0, y: 0, scale: 60, cos: 1, sin: 0 };
let glide = null, split = 0, wet = 0;                                // split and wet move smoothly between 0 and 1

/**
 * On a wide screen the map is turned so the row of stores runs from left to right, like the line map
 * in a Mumbai train. North is then to the right. On an upright screen, north is up.
 */
function measure() {
  screen.dpr = Math.min(2, devicePixelRatio || 1);
  screen.w = innerWidth;
  screen.h = innerHeight - $("dash").offsetHeight;
  screen.narrow = innerWidth <= 700;
  canvas.width = Math.round(innerWidth * screen.dpr);
  canvas.height = Math.round(innerHeight * screen.dpr);
  const turn = screen.w > screen.h ? (79 * Math.PI) / 180 : 0;
  camera.cos = Math.cos(turn);
  camera.sin = Math.sin(turn);
  $("needle").style.rotate = `${turn}rad`;
  $("tag-nearest").style.bottom = $("tag-engine").style.bottom = `${innerHeight - screen.h + (screen.narrow ? 15 : 0)}px`;
  document.querySelector(".credit").style.bottom = `${innerHeight - screen.h}px`;
  document.querySelector(".zoom").style.top = screen.narrow ? `${screen.h - 104}px` : `${screen.h / 2 - 60}px`;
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
  const list = [{ side: OURS, x: line, w: screen.w - line, h: screen.h }];
  if (split > 0.001) list.unshift({ side: NEAREST, x: 0, w: line, h: screen.h });
  return list;
}

/** The view that shows every store, or in Compare during a surge, the busy store and all it can turn to. */
function wholeView() {
  const w = state.compare ? screen.w / 2 : screen.w;
  const busy = evening().surges.findIndex((s) => surgeRunning(s, evening().now));
  const near = (s) => distance(data.stores[s], data.stores[busy]) < 4.6;
  const wanted = state.compare && busy >= 0 && !screen.narrow ? (hex) => near(evening().storesNear[hex][0]) : () => true;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  hexes.shapes.forEach((ring, hex) => {
    if (!wanted(hex)) return;
    for (const corner of ring) {
      const [a, b] = toTurned(...corner);
      x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b);
    }
  });
  const top = screen.narrow ? 138 : 40, bottom = 26, side = 8;
  // Half a phone is very narrow, so there the thin outskirts may run off the side.
  const width = state.compare && screen.narrow ? (x1 - x0) * 0.8 : x1 - x0;
  const scale = Math.min((w - 2 * side) / width, (screen.h - top - bottom) / (y1 - y0));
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
  const goal = state.compare ? 1 : 0;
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
    waiting: new Float32Array(count),     // orders waiting in each hexagon now
    level: new Float32Array(count),       // the same, moving smoothly
    lines: new Float32Array(hexes.edges.length),
    owner: side.areas.map((a) => a.store), flash: new Float32Array(count).fill(9),     // seconds since it changed store
    bikes: side.riders.map(() => ({ x: null, y: null, angle: 0, dx: 0, dy: 0, parked: null, sx: 0, sy: 0 })),
    labels: data.stores.map(() => 0),
  };
}

const FLASH_S = 3;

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

    if (side.areas[hex].store !== look.owner[hex]) { look.owner[hex] = side.areas[hex].store; look.flash[hex] = 0; }
    look.flash[hex] += dt * Math.sqrt(state.speed);     // shorter when the evening runs faster, or every area would glow
  });
  // A hexagon that has just changed store gets a thick yellow rim that thins out.
  corners.forEach((ring, hex) => {
    if (look.flash[hex] >= FLASH_S) return;
    ctx.save();
    trace(ring);
    ctx.clip();
    ctx.strokeStyle = COLOUR.taxi;
    ctx.lineWidth = 6 + Math.min(44, camera.scale * 0.42) * (1 - look.flash[hex] / FLASH_S) ** 1.5;
    ctx.stroke();
    ctx.restore();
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

/** For a moment, a line shows which store took over an area. It comes back when the area is clicked. */
function drawTethers(pane, side, look) {
  const pick = state.selection;
  ctx.setLineDash([6, 5]);
  side.areas.forEach(({ store }, hex) => {
    const asked = pick?.type === "hex" && pick.side === pane.side && pick.hex === hex;
    if (!asked && look.flash[hex] >= FLASH_S) return;
    const middle = middleOf(data.hexagons[hex]), [x, y] = toScreen(pane, middle.x, middle.y);
    const [sx, sy] = toScreen(pane, data.stores[store].x, data.stores[store].y);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(sx, sy);
    for (const [width, colour] of [[4.5, COLOUR.tar], [2, COLOUR.taxi]]) { ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke(); }
    ctx.fillStyle = COLOUR.tar;
    ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill();
  });
  ctx.setLineDash([]);
}

function drawNumbers(pane, look, spots) {
  const size = clamp(camera.scale * 0.17, 11, 19);
  ctx.font = FONT(700, size);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  look.waiting.forEach((n, hex) => {
    if (n < 2 || camera.scale < 30) return;
    const middle = middleOf(data.hexagons[hex]), [x, y] = toScreen(pane, middle.x, middle.y);
    if (spots.some((s) => Math.hypot(s.x - x, s.y - y) < s.r + size * 0.8)) return;      // the store's own number is there
    ctx.fillStyle = inkFor(look.level[hex]) > 0.42 ? COLOUR.white : COLOUR.tar;
    ctx.fillText(n, x, y + 1);
  });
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
  return [...document.querySelectorAll(".board, .stages, .zoom, .tag, .credit")].filter((n) => !n.hidden).map((n) => {
    const b = n.getBoundingClientRect();
    return { x0: b.left - 3, y0: b.top - 3, x1: b.right + 3, y1: b.bottom + 3 };
  });
}
let panels = [];
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** Each name takes the free side of its store: above, right, left or below. It stays there while that side is free. */
function drawNames(pane, look, spots) {
  const size = screen.narrow ? 12 : 14, h = size + 5, bike = bikeSize(camera.scale) * 0.74;
  ctx.font = FONT(600, size);
  const taken = [], names = [], firm = [...panels];                    // firm: things a name may never touch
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
  const taken = [...panels, ...names, ...spots.map(({ x, y, r }) => ({ x0: x - r, y0: y - r, x1: x + r, y1: y + r }))];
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
    drawTethers(pane, side, look);
    drawNumbers(pane, look, spots);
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
    ctx.restore();
  }
  if (split > 0.001) { ctx.fillStyle = COLOUR.tar; ctx.fillRect((screen.w / 2) * split - 2, 0, 4, screen.h); }
  if (wet > 0.02 && !stillness.matches) drawRain(ctx, screen.w, screen.h, seconds, wet);
}

// ===================================================================== 4. the dashboard

const drums = [];                         // [method][score] -> function that turns the drums to a new value

/** Number drums like an old taxi meter. "pattern" has a # for each digit. */
function buildDrums(cell, pattern) {
  const box = el("span", { className: "drums" });
  box.setAttribute("aria-hidden", "true");
  const rolls = [];
  for (const mark of pattern) {
    if (mark !== "#") { box.append(el("span", { className: mark === "%" ? "mark wide" : "mark", textContent: mark })); continue; }
    const roll = el("span", {}, ..."0123456789 ".split("").map((d) => el("b", { textContent: d })));
    rolls.push(roll);
    box.append(el("span", { className: "drum" }, roll));
  }
  cell.append(box);
  return (value, decimals = 0) => {
    const digits = value === null ? "" : value.toFixed(decimals).replace(".", "");
    const text = digits.padStart(rolls.length, " ").slice(-rolls.length);
    if (cell.dataset.shown === text) return;
    cell.dataset.shown = text;
    cell.setAttribute("aria-label", value === null ? "no value yet" : value.toFixed(decimals));
    // Each drum holds 0 to 9 and a blank, so one step is an eleventh of its height.
    rolls.forEach((roll, i) => { roll.style.transform = `translateY(${(-(text[i] === " " ? 10 : +text[i]) / 11) * 100}%)`; });
  };
}

function buildMeter() {
  for (const row of $("meter").tBodies[0].rows) drums.push(["###%", "##.#", "###", "##"].map((pattern, i) => buildDrums(row.cells[i + 1], pattern)));
}

function showScores() {
  evening().sides.forEach((side, i) => {
    const score = scoreSide(evening(), side);
    drums[i][0](score.onTimeShare === null ? null : Math.floor(score.onTimeShare * 100));
    drums[i][1](score.averageMin, 1);
    drums[i][2](score.lostTotal);
    drums[i][3](score.idleRiders);
  });
}

/** The four stages, each lit by the engine event itself. */
function showStages() {
  const { stages } = evening().sides[OURS];
  const was = $("stages").hidden;
  $("stages").hidden = !stages;
  if (stages) for (const item of $("stages").children) {
    const stage = stages[item.dataset.stage];
    item.classList.toggle("on", !!stage);
    item.lastElementChild.textContent = stage ? clockText(stage.at) : "";
  }
  if (was !== $("stages").hidden) panels = covered();
}

/** The newest event in at most 8 words. The full activity log opens below it. */
function statusLine() {
  const side = evening().sides[OURS], now = evening().now, name = (s) => data.stores[s].name;
  if (isOver()) return "Evening over";
  if (!state.playing) return "Paused";
  if (evening().closed.every(Boolean)) return "All stores closed";
  const line = side.log.findLast((l) => l.kind !== "demand" && l.kind !== "plan");
  if (line && now - line.now < 2.5) {
    if (line.kind === "surge") return `Surge detected at ${name(line.store)}`;
    if (line.kind === "calm") return `Surge over at ${name(line.store)}`;
    if (line.kind === "move") return `${line.riders} ${line.riders === 1 ? "rider" : "riders"} sent to ${name(line.store)}`;
    if (line.kind === "rain") return evening().rain ? "Heavy rain, all bikes slower" : "Rain has eased";
    if (line.kind === "store" && line.text.length < 40) return line.text;
    if (line.kind === "away") return `Turning orders away near ${name(line.store)}`;
    if (line.kind === "area") {
      const moves = side.log.filter((l) => l.kind === "area" && l.from === line.from && now - l.now < 2.5).length;
      return moves === 1 ? `Area moved to ${name(line.store)}` : `${moves} areas moved from ${name(line.from)}`;
    }
  }
  const alarm = side.alarms.findIndex(Boolean);
  if (alarm >= 0 && side.stores[alarm].ready.length && !side.riders.some((r) => r.status === "idle" && r.at === alarm)) {
    return `No riders free at ${name(alarm)}, ${waitingAt(side, alarm)} waiting`;
  }
  if (alarm >= 0) return `${waitingAt(side, alarm)} orders waiting at ${name(alarm)}`;
  const waiting = countWaiting(side);
  return evening().rain ? `Heavy rain, ${waiting} orders waiting` : `Normal evening, ${waiting} orders waiting`;
}

function showLog() {
  const lines = evening().sides[OURS].log.slice(-40).reverse();
  $("log").replaceChildren(...lines.map((l) => el("li", {}, el("time", { textContent: clockText(l.now) }), el("span", { textContent: l.text }))));
  if (!lines.length) $("log").append(el("li", {}, el("time", { textContent: clockText(evening().now) }), el("span", { textContent: "Normal evening" })));
}

const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const setPressed = (id, on) => { if ($(id).getAttribute("aria-pressed") !== String(on)) $(id).setAttribute("aria-pressed", on); };

/** Brings every switch, number and word in line with the simulation. */
function refresh() {
  const world = evening(), { switches } = state;
  setText($("clock"), clockText(world.now));
  setText($("status-text"), statusLine());
  setPressed("surge", surgeRunning(world.surges[state.store], world.now));
  setPressed("rain", world.rain);
  setPressed("close", world.closed[state.store]);
  for (const name of ["group", "borrow", "shift"]) setPressed(name, switches[name] || switches.auto);
  setPressed("auto", switches.auto);
  setPressed("compare", state.compare);
  setPressed("play", state.playing && !isOver());
  $("play").disabled = isOver();
  $("play").setAttribute("aria-label", state.playing ? "Pause" : "Play");
  if (+$("store").value !== state.store) $("store").value = state.store;
  // Once a second is enough for the scores, so the drums come to rest and can be read.
  if (performance.now() - lastScores > 1000) { lastScores = performance.now(); showScores(); }
  showStages();
  if (!$("log").hidden) showLog();
  showPopup();
}

// ------------------------------------------------ what each control does

const press = {
  surge() {
    const { store } = state;
    if (surgeRunning(evening().surges[store], evening().now)) change({ type: "surgeStop", store });
    else change({ type: "surge", store, size: +$("size").value });
  },
  rain: () => change({ type: "rain", on: !evening().rain }),
  close: () => change({ type: "closed", store: state.store, closed: !evening().closed[state.store] }),
  group: () => flip("group"),
  borrow: () => flip("borrow"),
  shift: () => flip("shift"),
  auto: () => flip("auto"),
  compare() {
    state.compare = !state.compare;
    // With every switch off both maps would be the same method. Compare then shows the full engine.
    if (state.compare && !Object.values(state.switches).some(Boolean)) flip("auto");
    if (!state.compare && state.selection?.side === NEAREST) state.selection = null;
    $("tag-nearest").hidden = $("tag-engine").hidden = !state.compare;
    $("tag-nearest").style.left = "0px";
    $("tag-engine").style.left = `${screen.w / 2 + 2}px`;
    moveCamera(wholeView());
    panels = covered();
    refresh();
  },
  play() { state.playing = !state.playing; refresh(); },
  speed() {
    state.speed = SPEEDS[(SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length];
    $("speed").textContent = `${state.speed}×`;
    $("speed").setAttribute("aria-label", `Speed: ${state.speed} minutes each second`);
  },
  restart() { state.playing = true; startEvening(); moveCamera(wholeView()); refresh(); },
};

/** Auto is all three together, plus the parts of the engine that have no button of their own. */
function flip(name) {
  const { switches } = state, auto = switches.auto;
  if (name === "auto") Object.assign(switches, { group: !auto, borrow: !auto, shift: !auto, auto: !auto });
  else { switches[name] = !switches[name]; switches.auto = false; }
  change({ type: "switches", ...switches });
}

function chooseStore(s) { state.store = s; refresh(); }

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
    const tooFar = i === OURS && state.switches.shift && distance(middleOf(data.hexagons[hex]), data.stores[area.store]) > SETTINGS.engine.maxStoreKm;
    const reason = tooFar ? `No open store within ${SETTINGS.engine.maxStoreKm} km` : evening().storesNear[hex][0] === area.store ? "Nearest store" : "Nearest open store";
    return { options: estimateArea(evening(), side, hex), store: area.store, reason };
  }
  const { options, factor } = last.why, first = options[0], took = options.find((o) => o.store === area.store);
  const reasons = {
    nearest: () => "Nearest store",
    faster: () => `${Math.round(first.eta - took.eta)} min faster than ${name(first.store)}`,
    spare: () => `In time, and spares ${name(first.store)}`,
    leastHarm: () => "Late everywhere, delays others least here",
    stock: () => `${name(first.store)} is out of an item`,
    closed: () => `${name(first.store)} is closed`,
    spoils: () => `Too far from ${name(first.store)} for frozen food`,
  };
  return { options, store: area.store, reason: (reasons[factor] ?? reasons.nearest)(), at: last.placedAt };
}

function popupContent(pick) {
  const side = evening().sides[pick.side];
  const count = (n, words) => el("p", { className: "count" }, el("b", { textContent: n }), words);
  if (pick.type === "hex") {
    const { options, store, reason } = explainArea(pick);
    const most = screen.narrow ? 3 : 5;
    const rows = options.filter((o, i) => i < most || o.store === store).map((o) => {
      const time = o.out === "closed" ? "closed" : o.out === "stock" ? "no stock" : o.eta > SETTINGS.cancelMin ? `${SETTINGS.cancelMin}+ min` : `${Math.round(o.eta)} min`;
      const row = el("tr", { className: o.store === store ? "chosen" : "" }, el("td", { textContent: data.stores[o.store].name }), el("td", { textContent: time }));
      if (o.store === store) row.setAttribute("aria-current", "true");
      return row;
    });
    const waiting = looks[pick.side].waiting[pick.hex];
    return [data.areaNames[pick.hex] && el("h2", { textContent: data.areaNames[pick.hex] }), count(waiting, "waiting"), el("table", {}, ...rows), el("p", { className: "why", textContent: reason })];
  }
  if (pick.type === "store") {
    const inStore = side.riders.filter((r) => r.status === "idle" && r.at === pick.store).length, based = side.riders.filter((r) => r.base === pick.store && r.status !== "off").length;
    return [el("h2", { textContent: data.stores[pick.store].name }), count(waitingAt(side, pick.store), "waiting"), count(`${inStore}/${based}`, "riders in")];
  }
  const rider = side.riders[pick.rider];
  if (rider.status === "idle") return [count(Math.floor(evening().now - rider.idleSince), "min idle")];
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
    box.style.transform = `translate(6px, ${screen.h - box.offsetHeight - (state.compare ? 50 : 24)}px)`;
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
  const top = clamp(y - h / 2, 90, screen.h - h - 30);
  box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  box.style.bottom = "auto";
}

// ------------------------------------------------ mouse, touch and keyboard

const fingers = new Map();
let travelled = 0;

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 1) travelled = 0;
});
canvas.addEventListener("pointermove", (e) => {
  const before = fingers.get(e.pointerId);
  if (!before) { if (e.pointerType === "mouse") canvas.classList.toggle("over", !!thingAt(e.clientX, e.clientY)); return; }
  const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
  const dx = e.clientX - before.x, dy = e.clientY - before.y;
  travelled += Math.hypot(dx, dy);
  if (other) {
    const spread = (p) => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y)), now = { x: e.clientX, y: e.clientY };
    zoomAt(paneAt(other.x), (now.x + other.x) / 2, (now.y + other.y) / 2, spread(now) / spread(before));
    travelled += 10;                      // a pinch is never a click
  } else if (travelled > 5) { canvas.classList.add("dragging"); drag(dx, dy); }
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
});
const lift = (e) => {
  if (!fingers.delete(e.pointerId)) return;
  canvas.classList.remove("dragging");
  if (e.type === "pointerup" && travelled <= 5 && !fingers.size) select(thingAt(e.clientX, e.clientY));
};
canvas.addEventListener("pointerup", lift);
canvas.addEventListener("pointercancel", lift);
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  zoomAt(paneAt(e.clientX), e.clientX, e.clientY, Math.exp(-clamp(e.deltaY * (e.deltaMode ? 24 : 1), -240, 240) * 0.0016));
}, { passive: false });

const zoomMiddle = (factor) => { const pane = panes().at(-1); zoomAt(pane, pane.x + pane.w / 2, pane.h / 2, factor); };

/** Next bike on the road, or next busiest area, for people without a mouse. */
function stepThrough(type) {
  const side = evening().sides[OURS], look = looks[OURS], now = state.selection;
  const list = type === "bike" ? side.riders.flatMap((r, i) => (r.trip ? [i] : []))
    : [...look.waiting.keys()].filter((h) => look.waiting[h] > 0 || side.areas[h].from !== null).sort((a, b) => look.waiting[b] - look.waiting[a] || a - b);
  if (!list.length) return;
  const at = now?.type === type ? list.indexOf(now.rider ?? now.hex) : -1, next = list[(at + 1) % list.length];
  select(type === "bike" ? { type, rider: next, side: OURS } : { type, hex: next, side: OURS });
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
  if (e.key !== "Escape") return;
  select(null);
  toggleLog(false);
});

function toggleLog(open = $("log").hidden) {
  $("log").hidden = !open;
  $("status").setAttribute("aria-expanded", open);
  if (open) showLog();
  panels = covered();
}

// ===================================================================== 6. the demo

/**
 * If nobody touches the page for 10 seconds, it tells the story once by pressing its own buttons.
 * Each press waits for the simulation, never for a clock on the wall. Any click hands control back.
 */
const demo = { idle: 0, step: -1, since: 0, over: false };
const STORY = [
  { press: "surge", when: () => true },
  { press: "group", when: (min, side) => side.stages?.detected && min >= 6 },
  { press: "borrow", when: (min) => min >= 3 },
  { press: "shift", when: (min) => min >= 3 },
  { press: "compare", when: (min, side) => side.stages?.moved && min >= 5 },
];

function stepDemo(dt) {
  if (demo.over || document.hidden) return;
  demo.idle += dt;
  if (demo.idle < 10 || !state.playing) return;
  const next = STORY[demo.step + 1], side = evening().sides[OURS];
  if (!next) { demo.over = true; return; }
  if (demo.step >= 0 && !next.when(evening().now - demo.since, side)) return;
  demo.step++;
  demo.since = evening().now;
  if ($(next.press).getAttribute("aria-pressed") === "false") press[next.press]();
  $(next.press).classList.add("shown");
  setTimeout(() => $(next.press).classList.remove("shown"), 1400);
}
for (const type of ["pointerdown", "keydown", "wheel", "click"]) addEventListener(type, () => { demo.over = true; }, { capture: true, passive: true });

// ===================================================================== 7. the main loop

let lastFrame = performance.now(), lastRefresh = 0, lastScores = 0;
let weatherClock = 0;                     // rain hangs in the air while the evening is paused

function frame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  stepDemo(dt);
  advance(dt);
  stepCamera(dt);
  if (state.playing && !isOver()) weatherClock += dt;
  draw(dt, weatherClock);
  placePopup();
  if (now - lastRefresh > 200) { lastRefresh = now; refresh(); }
  requestAnimationFrame(frame);
}

function start() {
  data.stores.forEach((s, i) => $("store").append(el("option", { value: i, textContent: s.name })));
  $("store").addEventListener("change", (e) => chooseStore(+e.target.value));
  $("size").addEventListener("input", (e) => { $("size-text").textContent = `${e.target.value}×`; });
  for (const [id, action] of Object.entries(press)) $(id).addEventListener("click", action);
  $("zoom-in").addEventListener("click", () => zoomMiddle(1.5));
  $("zoom-out").addEventListener("click", () => zoomMiddle(1 / 1.5));
  $("fit").addEventListener("click", () => moveCamera(wholeView()));
  $("status").addEventListener("click", () => toggleLog());
  buildMeter();
  startEvening();
  measure();
  moveCamera(wholeView(), 0);
  refresh();
  addEventListener("resize", () => {
    measure();
    moveCamera(wholeView(), 0);
    $("tag-engine").style.left = `${screen.w / 2 + 2}px`;
    panels = covered();
  });
  panels = covered();
  // The first frame waits for the embedded font, so no label is measured in the wrong one.
  document.fonts.load(FONT(700, 15), "0").then(() => requestAnimationFrame(frame));
}
start();
