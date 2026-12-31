/*
 * engine.js: the simulation and the dispatch logic. It never touches the page.
 *
 * The page, the tests and the benchmark all import this one file, so the result a judge sees
 * live comes from the same code as the published numbers.
 *
 * Every ride follows the real streets (OpenStreetMap), so a winding way takes longer than a straight one.
 * Units are minutes and kilometres. "now" is minutes since the demo starts at 18:30.
 *
 * How the pieces fit:
 *   world   what happens to everybody: orders placed, rain, closed stores, surges
 *   side    how one method copes with it: its own stock, pickers, riders and order states
 * A world can hold any number of sides. Each gets the same orders at the same moment.
 * All state is plain data, so a running world can be copied to test a plan on the copy.
 */

export const SETTINGS = {
  startClock: 18 * 60 + 30,     // 18:30
  endClock: 22 * 60,            // the dataset's evening profile stops here
  stepMin: 0.1,                 // one step is 6 seconds
  surge: { buildMin: 2, holdMin: 20, fadeMin: 5, maxSize: 25 },
  riderKmh: 18,
  roadFactor: 1.4,              // only for tests without a street map: road distance divided by straight-line distance
  handoverMin: 1.5,
  rain: { travelFactor: 1.35, ridersStop: 0.25 },
  targetMin: 15,                // both methods are judged on this, always
  cancelMin: 30,
  spoilMin: { frozen: 12, chilled: 25, ambient: Infinity },
  maxPerTrip: 3,
  simpleBatchWaitMin: 3,

  // Choices inside our engine. Tuned on seeds 1 to 20 only (see tests/tune.mjs).
  engine: {
    // choosing a store
    maxStoreKm: 5,
    clearlyFasterMin: 2,        // leave the nearest store only if another is at least this much faster
    targetBufferMin: 0.5,       // aim to be this early, because estimates are not exact
    turnAwayMin: 28,
    surgePadMin: 3,             // in a surge late orders took about 6 minutes longer than planned, so customers are told more
    promisePadMin: 3,           // added to the estimate before we promise it to the customer
    lateDueMin: 27,             // planning deadline for orders that cannot make 15 minutes
    lateRideWeight: 3,          // late orders avoid long rides, which take a rider away for half an hour...
    lateQueueWeight: 2.5,       // ...and avoid stores with a picking list
    // choosing a trip
    lateValue: 0.2,             // worth of a late delivery, when one on time is worth 1
    spoiledCost: 1.3,           // spoiled food is worse than late food
    freshSpareMin: 1,           // keep this many minutes in hand before cold food spoils
    urgency: 0.6,               // how much we discount an order that could just as well take the next rider
    riderMinuteCost: 0.06,      // worth of a rider's minute while bags are piling up
    holdMin: 0.8,               // longest a rider waits for a bag that is nearly picked
    reserveRiders: 3,           // during a surge, keep this many in the store for orders that can be on time
    lateRescueMin: 24,          // but a late order this old goes at once, before the customer cancels
    legMin: 2.3,                // typical ride between two doors in one trip, used in estimates
    // sharing riders
    keepAtDonor: 4,             // a store that lends riders always keeps this many
    donorCaution: 1.6,          // a store keeps this many times the riders its own orders need
    shareEveryMin: 0.5,
    worthMoving: 1.6,           // a move must be worth this many on-time orders
    lookAheadMin: 4,            // during a surge, plan riders for the orders expected in this time
  },
};

export const METHODS = { nearest: "Nearest rider", simple: "Simple batching", eta: "Earliest arrival", engine: "Our engine" };

/** What each part switches on: grouped trips, orders shifted to other stores, picking in step with riders... */
export const PLANS = {
  alone: { name: "Each store alone", group: false, shift: false, pickInStep: false, borrow: false, promises: false },
  batching: { name: "Batching only", group: true, shift: true, pickInStep: true, borrow: false, promises: false },
  borrow: { name: "Batching and borrowed riders", group: true, shift: true, pickInStep: true, borrow: true, promises: false },
  full: { name: "Both, plus honest promises", group: true, shift: true, pickInStep: true, borrow: true, promises: true },
};

/** The page's switches. With all of them off, our side does exactly what the nearest-rider side does. */
function planFrom(plan) {
  if (typeof plan === "string") return { key: plan, ...PLANS[plan] };
  if (plan.auto) return planFrom("full");
  return { key: "switches", name: "Switches", group: !!plan.group, shift: !!plan.shift, borrow: !!plan.borrow, pickInStep: false, promises: false };
}

const S = SETTINGS;
const E = SETTINGS.engine;

// ===================================================================== small helpers

/** Seeded random numbers (mulberry32). The state lives in the object, so copies stay in step. */
function random(rng) {
  rng.state = (rng.state + 0x6d2b79f5) | 0;
  let t = Math.imul(rng.state ^ (rng.state >>> 15), 1 | rng.state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function poissonDraw(rng, mean) {
  const u = random(rng);
  let k = 0, p = Math.exp(-mean), sum = p;
  while (u > sum && k < 50) { k++; p *= mean / k; sum += p; }
  return k;
}

/** Chance of seeing this many orders or more if demand were normal. */
export function poissonTail(count, mean) {
  let p = Math.exp(-mean), below = 0;
  for (let k = 0; k < count; k++) { below += p; p *= mean / (k + 1); }
  return Math.max(0, 1 - below);
}

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Kilometres by street between two places. Every ride and every estimate in this file uses this. */
export const travelKm = (world, a, b) => (world.data.roads ? world.data.roads.km(a, b) : distance(a, b) * S.roadFactor);

/** Kilometres a rider still has to go to the next stop. */
const kmLeft = (rider) => (rider.leg ? Math.max(0, rider.leg.km - rider.leg.done) : 0);

/** Minutes to ride this many kilometres of street, slower in rain. */
export function rideMin(world, km) {
  return (km / S.riderKmh) * 60 * (world.rain ? S.rain.travelFactor : 1);
}

export function clockText(now) {
  const m = Math.floor(S.startClock + now + 1e-6);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

const indexOfMin = (list) => { let m = 0; for (let i = 1; i < list.length; i++) if (list[i] < list[m]) m = i; return m; };
const removeFrom = (list, item) => { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); };
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ===================================================================== the streets

/**
 * Street distances over the OpenStreetMap roads that are saved with the page. A door joins the nearest
 * street where that street passes it, and the way from there is the shortest path (Dijkstra).
 * One search gives the distance from a place to the whole city, so it is kept and used again.
 */
export function buildRoads(map, stores, keep = 400) {
  const u = map.unitKm, count = map.nodes.length / 2, X = new Float64Array(count), Y = new Float64Array(count);
  for (let i = 0, x = 0, y = 0; i < count; i++) { x += map.nodes[2 * i]; y += map.nodes[2 * i + 1]; X[i] = x * u; Y[i] = y * u; }
  const from = [], to = [], length = [], shape = [], along = [];
  for (const flat of map.roads) {
    for (let i = 0, a = 0; i < flat.length;) {
      a += flat[i];
      const b = a + flat[i + 1], bends = flat[i + 2], points = [X[a], Y[a]], km = [0];
      let x = X[a] / u, y = Y[a] / u;
      const add = (px, py) => { const n = points.length; km.push(km.at(-1) + Math.hypot(px - points[n - 2], py - points[n - 1])); points.push(px, py); };
      for (let j = i + 3; j < i + 3 + 2 * bends; j += 2) { x += flat[j]; y += flat[j + 1]; add(x * u, y * u); }
      add(X[b], Y[b]);
      from.push(a); to.push(b); length.push(km.at(-1)); shape.push(points); along.push(km);
      i += 3 + 2 * bends;
    }
  }
  // For every junction, the roads that meet there.
  const first = new Int32Array(count + 1);
  for (let e = 0; e < from.length; e++) { first[from[e] + 1]++; first[to[e] + 1]++; }
  for (let i = 0; i < count; i++) first[i + 1] += first[i];
  const fill = first.slice(), next = new Int32Array(first[count]), cost = new Float64Array(first[count]);
  for (let e = 0; e < from.length; e++) {
    next[fill[from[e]]] = to[e]; cost[fill[from[e]]++] = length[e];
    next[fill[to[e]]] = from[e]; cost[fill[to[e]]++] = length[e];
  }
  // Roads by square of 250 metres, to find the nearest one quickly.
  const CELL = 0.25, cells = new Map(), key = (i, j) => i * 100003 + j;
  shape.forEach((p, e) => {
    const touched = new Set();
    for (let k = 2; k < p.length; k += 2) {
      const steps = Math.max(1, Math.ceil(Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]) / 0.1));
      for (let q = 0; q <= steps; q++) touched.add(key(Math.floor((p[k - 2] + ((p[k] - p[k - 2]) * q) / steps) / CELL), Math.floor((p[k - 1] + ((p[k + 1] - p[k - 1]) * q) / steps) / CELL)));
    }
    for (const c of touched) { if (!cells.has(c)) cells.set(c, []); cells.get(c).push(e); }
  });

  /** The nearest point on a street: which road, how far along it, and how far away it is. */
  function join(x, y) {
    let best = null;
    const ci = Math.floor(x / CELL), cj = Math.floor(y / CELL);
    for (let ring = 1; ring < 12 && (!best || best.off > (ring - 1) * CELL); ring++) {
      for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) for (const e of cells.get(key(ci + i, cj + j)) ?? []) {
        const p = shape[e];
        for (let k = 2; k < p.length; k += 2) {
          const dx = p[k] - p[k - 2], dy = p[k + 1] - p[k - 1];
          const share = Math.max(0, Math.min(1, ((x - p[k - 2]) * dx + (y - p[k - 1]) * dy) / (dx * dx + dy * dy || 1)));
          const off = Math.hypot(p[k - 2] + dx * share - x, p[k - 1] + dy * share - y);
          if (!best || off < best.off) best = { road: e, off, at: along[e][k / 2 - 1] + share * (along[e][k / 2] - along[e][k / 2 - 1]) };
        }
      }
    }
    return best;
  }

  const heapNode = new Int32Array(4 * from.length + 8), heapKm = new Float64Array(4 * from.length + 8);
  /** Street kilometres from one place to every junction. */
  function reach(place) {
    const km = new Float32Array(count).fill(Infinity);
    let size = 0;
    const push = (node, d) => {
      let i = size++;
      for (; i > 0;) { const up = (i - 1) >> 1; if (heapKm[up] <= d) break; heapNode[i] = heapNode[up]; heapKm[i] = heapKm[up]; i = up; }
      heapNode[i] = node; heapKm[i] = d;
    };
    const seed = (node, d) => { if (d < km[node]) { km[node] = d; push(node, d); } };
    seed(from[place.road], place.at);
    seed(to[place.road], length[place.road] - place.at);
    while (size) {
      const node = heapNode[0], d = heapKm[0], lastNode = heapNode[--size], lastKm = heapKm[size];
      for (let i = 0; ;) {
        let down = 2 * i + 1;
        if (down >= size) { heapNode[i] = lastNode; heapKm[i] = lastKm; break; }
        if (down + 1 < size && heapKm[down + 1] < heapKm[down]) down++;
        if (heapKm[down] >= lastKm) { heapNode[i] = lastNode; heapKm[i] = lastKm; break; }
        heapNode[i] = heapNode[down]; heapKm[i] = heapKm[down]; i = down;
      }
      if (d > km[node] + 1e-5) continue;           // 1 centimetre: finer than that is only rounding
      for (let i = first[node]; i < first[node + 1]; i++) {
        const far = d + cost[i];
        if (far < km[next[i]] - 1e-5) { km[next[i]] = far; push(next[i], far); }
      }
    }
    return km;
  }

  const places = new Map(), known = new WeakMap();     // by position, and by order or store
  function placeOf(thing) {
    const { x, y } = thing, before = known.get(thing);
    if (before && before.x === x && before.y === y) return before;      // riders move, so their position is checked
    const name = `${x},${y}`;
    let place = places.get(name);
    if (!place) {
      place = { ...join(x, y), x, y, km: null, isStore: false };
      places.set(name, place);
      // Forget the oldest searches, or a long evening would fill the memory. Stores stay for ever.
      if (places.size > keep) for (const [old, p] of places) if (!p.isStore) { p.km = null; places.delete(old); break; }
    }
    known.set(thing, place);
    return place;
  }
  for (const store of stores) placeOf(store).isStore = true;

  /** The search always starts from the store, or else from the more western door, so the answer never depends on what came before. */
  function km(a, b) {
    if (a.x === b.x && a.y === b.y) return 0;
    let p = placeOf(a), q = placeOf(b);
    if (q.isStore !== p.isStore ? q.isStore : q.x < p.x || (q.x === p.x && q.y < p.y)) [p, q] = [q, p];
    p.km ??= reach(p);
    const direct = p.road === q.road ? Math.abs(p.at - q.at) : Infinity;
    return p.off + q.off + Math.min(direct, p.km[from[q.road]] + q.at, p.km[to[q.road]] + length[q.road] - q.at);
  }
  return { km };
}

// ===================================================================== the world

export function createWorld(data, { seed = 1, methods = ["nearest", "engine"], plan = "full" } = {}) {
  const world = {
    data, seed, startPlan: plan, tick: 0, now: 0, orderCount: 0, rain: false,
    closed: data.stores.map(() => false),
    surges: data.stores.map(() => null),
    events: [],                 // what the judge changed and when, so an evening can be replayed exactly
    demand: data.stores.map((_, s) => newDemandStream(seed, s, data.samples[s].length)),
    storesNear: data.hexagons.map((hexagon) => storesByDistance(data, middleOf(hexagon))),
    sides: [],
  };
  world.sides = methods.map((method) => createSide(world, method, plan));
  return world;
}

export const middleOf = ({ outline }) => ({
  x: outline.reduce((sum, p) => sum + p[0], 0) / outline.length,
  y: outline.reduce((sum, p) => sum + p[1], 0) / outline.length,
});

const storesByDistance = (data, place) => data.stores.map((_, s) => s).sort((a, b) => distance(data.stores[a], place) - distance(data.stores[b], place));

/** One random stream per store: a surge at Chembur never changes the orders Powai receives. */
function newDemandStream(seed, store, sampleCount) {
  const rng = { state: Math.imul(seed + 1, 2654435761) ^ Math.imul(store + 1, 1597334677) };
  return { rng, deck: shuffledDeck(rng, sampleCount), used: 0 };
}

/** Live orders are dealt like cards. Drawing with replacement would repeat addresses and flatter batching. */
function shuffledDeck(rng, n) {
  const deck = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random(rng) * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function createSide(world, method, plan) {
  const { data } = world;
  const riders = [];
  data.stores.forEach((store, home) => {
    const pickFrom = { state: Math.imul(world.seed + 11, 48271) ^ (home * 7919) };
    const stopping = shuffledDeck(pickFrom, store.riders.length).slice(0, Math.round(store.riders.length * S.rain.ridersStop));
    store.riders.forEach((name, i) => riders.push({
      name, home, base: home, at: home, x: store.x, y: store.y,
      status: "idle",           // idle, riding, handover, returning, off
      stops: [], leg: null, until: 0, trip: null, idleSince: 0,
      stopsInRain: stopping.includes(i), why: null,
    }));
  });
  return {
    method, plan: planFrom(plan),
    stores: data.stores.map((store) => ({
      stock: store.stock.slice(), queue: [], ready: [],
      hold: null,               // why bags are ready but no rider has left yet
      pickers: Array.from({ length: store.pickers }, () => ({ order: null, doneAt: 0 })),
    })),
    riders, orders: [], open: [],
    recent: [],                 // last 5 minutes of demand, for the surge detector
    alarms: data.stores.map(() => null),
    log: [], turnedAwayLogged: -99,
    areas: world.storesNear.map(([nearest]) => ({ store: nearest, from: null, changedAt: -99 })),   // who serves each hexagon
    stages: null,               // what our engine has done about the current surge, and when
    waiting: [0], peak: { count: 0, at: 0 },      // orders not yet out of a store, noted every half minute
    trips: 0, ordersOnTrips: 0, idleMin: 0, shiftMin: 0, lastShare: -99,
  };
}

/** Everything a judge can change goes through here and is remembered. */
export function applyEvent(world, event) {
  world.events.push({ ...event, tick: world.tick });
  if (event.type === "surge") {
    world.surges[event.store] = { start: world.now, size: event.size };
    for (const side of world.sides) addLog(world, side, "demand", `Demand at ${storeName(world, event.store)} starts climbing to ${event.size} times normal`, event.store);
  }
  if (event.type === "surgeStop") {
    // Demand fades from where it is now, over the usual 5 minutes.
    const { buildMin, holdMin } = S.surge;
    world.surges[event.store] = { start: world.now - buildMin - holdMin, size: surgeLevel(world.surges[event.store], world.now) };
  }
  if (event.type === "switches") for (const side of world.sides) if (side.method === "engine") side.plan = planFrom(event);
  if (event.type === "rain") setRain(world, event.on);
  if (event.type === "closed") setClosed(world, event.store, event.closed);
  if (event.type === "plan") {
    world.sides.forEach((side) => { if (side.method === "engine") side.plan = planFrom(event.plan); });
    for (const side of world.sides) if (side.method === "engine") addLog(world, side, "plan", `Plan changed to: ${PLANS[event.plan].name.toLowerCase()}`);
  }
}

function setRain(world, on) {
  if (world.rain === on) return;
  world.rain = on;
  for (const side of world.sides) {
    let stopped = 0;
    for (const rider of side.riders) {
      if (on && rider.stopsInRain) { stopped++; if (!rider.trip) stopRiding(rider); }
      if (!on && rider.status === "off") sendToStore(world, rider, rider.home, { type: "home", text: "The rain has eased, so this rider is back on shift" });
    }
    addLog(world, side, "rain", on
      ? `Heavy rain: rides take ${S.rain.travelFactor} times as long and ${stopped} riders stop after their current trip`
      : "Rain has eased and riders are coming back");
  }
}

function setClosed(world, s, closed) {
  if (world.closed[s] === closed) return;
  world.closed[s] = closed;
  for (const side of world.sides) {
    addLog(world, side, "store", `${storeName(world, s)} ${closed ? "closed" : "reopened"}`, s);
    if (!closed) continue;
    // Bags already picked or being picked still go out. Orders not started move to another store.
    const waiting = side.stores[s].queue.splice(0);
    for (const id of waiting) {
      const order = side.orders[id];
      returnStock(side, order);
      placeOrder(world, side, order);
    }
    if (waiting.length) addLog(world, side, "store", `${plural(waiting.length, "order")} not yet picked had to find another store`, s);
  }
}

const storeName = (world, s) => world.data.stores[s].name;

function addLog(world, side, kind, text, store = null, more = {}) {
  side.log.push({ now: world.now, kind, text, store, ...more });
}

// ===================================================================== demand

export function normalPerHour(world, s, now = world.now) {
  const slot = Math.floor((S.startClock + now - 18 * 60) / 30);
  const row = world.data.normal.ordersPerHour[s];
  return row[Math.max(0, Math.min(row.length - 1, slot))];
}

/** How many times normal the demand is: climbs for 2 minutes, holds for 20, fades over 5. */
export function surgeLevel(surge, now) {
  if (!surge) return 1;
  const { buildMin, holdMin, fadeMin } = S.surge;
  const t = now - surge.start, extra = surge.size - 1;
  if (t < 0) return 1;
  if (t < buildMin) return 1 + extra * (t / buildMin);
  if (t < buildMin + holdMin) return surge.size;
  if (t < buildMin + holdMin + fadeMin) return 1 + extra * (1 - (t - buildMin - holdMin) / fadeMin);
  return 1;
}

export const surgeRunning = (surge, now) => !!surge && now - surge.start < S.surge.buildMin + S.surge.holdMin + S.surge.fadeMin;

function drawOrders(world) {
  const { data, now } = world;
  const list = [];
  data.stores.forEach((_, s) => {
    const stream = world.demand[s];
    // The surge size already includes its cause, so rain does not multiply it a second time.
    const times = Math.max(surgeLevel(world.surges[s], now), world.rain ? data.rainUplift : 1);
    const count = poissonDraw(stream.rng, (normalPerHour(world, s) / 60) * S.stepMin * times);
    for (let i = 0; i < count; i++) {
      if (stream.used === stream.deck.length) { stream.deck = shuffledDeck(stream.rng, stream.deck.length); stream.used = 0; }
      const [x, y, hex, items] = data.samples[s][stream.deck[stream.used++]];
      const kinds = items.map(([p]) => data.products[p].cold);
      const cold = kinds.includes("frozen") ? "frozen" : kinds.includes("chilled") ? "chilled" : "ambient";
      list.push({ id: world.orderCount++, placedAt: now, x, y, hex, zone: s, items, cold });
    }
  });
  return list;
}

// ===================================================================== one step

export function stepWorld(world) {
  world.tick++;
  world.now = world.tick * S.stepMin;
  const arrivals = drawOrders(world);
  for (const side of world.sides) stepSide(world, side, arrivals);
}

function stepSide(world, side, arrivals) {
  finishPicking(world, side);
  for (const rider of side.riders) moveRider(world, side, rider);
  cancelOldOrders(world, side);
  if (side.method === "engine") watchForSurges(world, side, arrivals);
  for (const arrival of arrivals) {
    const order = { ...arrival, state: "new", store: null, promise: S.targetMin, due: S.targetMin,
      pickStart: null, pickedAt: null, leftAt: null, endedAt: null, spoiled: false, accepted: false, lostTo: null, lastStore: null, rider: null, why: null };
    side.orders.push(order);
    side.open.push(order.id);
    placeOrder(world, side, order);
  }
  startPicking(world, side);
  sendRiders(world, side);
  if (side.method === "engine") shareRiders(world, side);
  updateAreas(world, side);
  const waiting = countWaiting(side);
  if (waiting > side.peak.count) side.peak = { count: waiting, at: world.now };
  if (world.tick % 5 === 0) side.waiting.push(waiting);
  for (const rider of side.riders) {
    if (rider.status === "off") continue;
    side.shiftMin += S.stepMin;
    if (rider.status === "idle") side.idleMin += S.stepMin;
  }
}

// ===================================================================== orders and stock

/** Index of the first item this store cannot supply in full, or -1. */
function missingItem(store, order) {
  const line = order.items.find(([product, qty]) => store.stock[product] < qty);
  return line ? line[0] : -1;
}

function reserveStock(store, order) { for (const [product, qty] of order.items) store.stock[product] -= qty; }

function returnStock(side, order) {
  if (order.store === null) return;
  for (const [product, qty] of order.items) side.stores[order.store].stock[product] += qty;
  order.store = null;
}

/** Orders accepted but still in a store: on the picking list, being picked, or bagged. */
export const countWaiting = (side) => side.open.reduce((n, id) => n + (side.orders[id].leftAt === null), 0);

/** Orders end in exactly one of two states: delivered, or lost with a reason. */
function loseOrder(world, side, order, reason) {
  order.state = "lost";
  order.lostTo = reason;        // cancelled, stock, turnedAway or closed
  order.endedAt = world.now;
  removeFrom(side.open, order.id);
}

function cancelOldOrders(world, side) {
  for (const id of side.open.slice()) {
    const order = side.orders[id];
    if (order.leftAt !== null || world.now - order.placedAt < S.cancelMin) continue;
    const store = side.stores[order.store];
    removeFrom(store.queue, id);
    removeFrom(store.ready, id);
    for (const picker of store.pickers) if (picker.order === id) picker.order = null;
    const from = order.store;
    returnStock(side, order);
    order.lastStore = from;
    loseOrder(world, side, order, "cancelled");
  }
}

function placeOrder(world, side, order) {
  if (side.method === "engine" && side.plan.shift) chooseStore(world, side, order);
  else if (side.method === "eta") useFastestStore(world, side, order);
  else useNearestStore(world, side, order);
}

function joinStore(side, order, s, position) {
  const store = side.stores[s];
  reserveStock(store, order);
  order.store = s;
  order.state = "queued";
  order.accepted = true;        // from here on we may be late, but we may not turn the customer away
  store.queue.splice(position, 0, order.id);
}

// ===================================================================== picking

function finishPicking(world, side) {
  for (const store of side.stores) {
    for (const picker of store.pickers) {
      if (picker.order === null || picker.doneAt > world.now + 1e-9) continue;
      const order = side.orders[picker.order];
      order.state = "ready";
      order.pickedAt = world.now;
      store.ready.push(order.id);
      picker.order = null;
    }
  }
}

function startPicking(world, side) {
  side.stores.forEach((store, s) => {
    for (const picker of store.pickers) {
      if (picker.order !== null || !store.queue.length) continue;
      const position = side.method === "engine" && side.plan.pickInStep ? nextToPick(world, side, s) : 0;
      if (position < 0) return;
      const [id] = store.queue.splice(position, 1);
      picker.order = id;
      picker.doneAt = world.now + world.data.stores[s].pickMin;
      side.orders[id].state = "picking";
      side.orders[id].pickStart = world.now;
    }
  });
}

// ===================================================================== riders

function startLeg(world, rider, to) {
  rider.leg = { x0: rider.x, y0: rider.y, x1: to.x, y1: to.y, km: travelKm(world, rider, to), done: 0 };
}

function sendToStore(world, rider, s, why = null) {
  rider.status = "returning";
  rider.at = null;
  rider.base = s;
  rider.why = why;
  startLeg(world, rider, world.data.stores[s]);
}

function stopRiding(rider) {
  rider.status = "off";
  rider.at = null;
  rider.leg = null;
  rider.why = { type: "off", text: "Stopped for heavy rain. Comes back when it eases" };
}

/** Leave the store with bags that are ready. Bags are taken in delivery order. */
function startTrip(world, side, rider, ids, why) {
  const store = side.stores[rider.at];
  rider.trip = { from: rider.at, orders: ids.slice(), leftAt: world.now, why };
  rider.stops = ids.slice();
  rider.why = null;
  rider.at = null;
  rider.status = "riding";
  for (const id of ids) {
    const order = side.orders[id];
    removeFrom(store.ready, id);
    order.state = "out";
    order.leftAt = world.now;
    order.rider = side.riders.indexOf(rider);
  }
  side.trips++;
  side.ordersOnTrips += ids.length;
  if (ids.length > 1) markStage(world, side, "grouped");
  startLeg(world, rider, side.orders[ids[0]]);
}

function moveRider(world, side, rider) {
  if (rider.status === "handover") {
    if (world.now >= rider.until - 1e-9) finishDrop(world, side, rider);
    return;
  }
  const leg = rider.leg;
  if (!leg) return;
  leg.done += S.stepMin / rideMin(world, 1);
  const share = leg.km > 0 ? Math.min(1, leg.done / leg.km) : 1;
  rider.x = leg.x0 + (leg.x1 - leg.x0) * share;
  rider.y = leg.y0 + (leg.y1 - leg.y0) * share;
  if (share < 1) return;
  rider.x = leg.x1;             // exactly at the door, not a rounding error away from it
  rider.y = leg.y1;
  rider.leg = null;
  if (rider.status === "riding") {
    rider.status = "handover";
    rider.until = world.now + S.handoverMin;
  } else {
    rider.status = "idle";
    rider.at = rider.base;
    rider.idleSince = world.now;
  }
}

function finishDrop(world, side, rider) {
  const order = side.orders[rider.stops.shift()];
  order.state = "delivered";
  order.endedAt = world.now;
  order.spoiled = world.now - order.pickedAt > S.spoilMin[order.cold] + 1e-9;
  removeFrom(side.open, order.id);
  if (rider.stops.length) {
    rider.status = "riding";
    startLeg(world, rider, side.orders[rider.stops[0]]);
    return;
  }
  rider.trip = null;
  if (world.rain && rider.stopsInRain) stopRiding(rider);
  else if (side.method === "engine") chooseNextStore(world, side, rider);
  else sendToStore(world, rider, rider.home, { type: "home", text: "Riders belong to one store, so this one goes back there" });
}

const idleRidersAt = (side, s) => side.riders.filter((r) => r.status === "idle" && r.at === s).sort((a, b) => a.idleSince - b.idleSince);

function sendRiders(world, side) {
  side.stores.forEach((store, s) => {
    if (!store.ready.length) { store.hold = null; return; }
    for (const rider of idleRidersAt(side, s)) {
      if (!store.ready.length) break;
      const trip = side.method === "simple" ? oldestBags(world, side, s)
        : side.method === "eta" ? oldestBags(world, side, s, 0)
        : side.method === "engine" && side.plan.group ? bestTrip(world, side, s)
        : oldestBag(world, side, s);
      if (!trip) break;
      startTrip(world, side, rider, trip.ids, trip.why);
    }
  });
}

// ===================================================================== today's methods

function useNearestStore(world, side, order) {
  let best = -1, bestKm = Infinity;
  world.data.stores.forEach((store, s) => {
    const km = distance(store, order);
    if (!world.closed[s] && km < bestKm) { best = s; bestKm = km; }
  });
  if (best < 0) return loseOrder(world, side, order, "closed");
  const missing = missingItem(side.stores[best], order);
  order.why = { nearestRule: true, store: best, km: bestKm, missing };
  if (missing >= 0) { order.lastStore = best; return loseOrder(world, side, order, "stock"); }
  joinStore(side, order, best, side.stores[best].queue.length);
}

/**
 * Earliest arrival: a stronger rival, used only in the benchmark. It knows every queue and every rider in
 * the city and sends each order to the open store that has it and can deliver it first. Riders take up to
 * 3 bags at once. But it plans each order on its own: no lent riders, no packing in step, no early no.
 */
function useFastestStore(world, side, order) {
  let best = -1, bestAt = Infinity, stock = false;
  world.data.stores.forEach((store, s) => {
    if (world.closed[s] || distance(store, order) > E.maxStoreKm) return;
    if (missingItem(side.stores[s], order) >= 0) { stock = true; return; }
    const job = planStore(world, side, s, [...side.stores[s].queue, order.id]).find((j) => j.id === order.id);
    const at = arrivalFrom(world, job, order, s);
    if (at < bestAt) { best = s; bestAt = at; }
  });
  if (best < 0) return loseOrder(world, side, order, stock ? "stock" : "closed");
  order.why = { nearestRule: false, store: best };
  joinStore(side, order, best, side.stores[best].queue.length);
}

const byAge = (side) => (a, b) => side.orders[a].placedAt - side.orders[b].placedAt || a - b;

/** Nearest rider: one order per rider, first come first served. */
function oldestBag(world, side, s) {
  const ids = side.stores[s].ready.slice().sort(byAge(side)).slice(0, 1);
  return { ids, why: { rule: "nearest" } };
}

/** Simple batching: up to 3 bags in arrival order, waiting up to 3 minutes to fill the trip. */
function oldestBags(world, side, s, waitMin = S.simpleBatchWaitMin) {
  const ready = side.stores[s].ready;
  const longestWait = world.now - Math.min(...ready.map((id) => side.orders[id].pickedAt));
  if (ready.length < S.maxPerTrip && longestWait < waitMin - 1e-9) return null;
  const ids = ready.slice().sort(byAge(side)).slice(0, S.maxPerTrip);
  const start = world.data.stores[s];
  const shortest = sequencesOf(ids).map((seq) => ({ seq, km: routeKm(world, side, start, seq) })).sort((a, b) => a.km - b.km)[0];
  return { ids: shortest.seq, why: { rule: "simple" } };
}

const SEQUENCES = { 1: [[0]], 2: [[0, 1], [1, 0]], 3: [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] };
const sequencesOf = (ids) => SEQUENCES[ids.length].map((seq) => seq.map((i) => ids[i]));

function routeKm(world, side, start, ids) {
  let km = 0, here = start;
  for (const id of ids) { km += travelKm(world, here, side.orders[id]); here = side.orders[id]; }
  return km;
}

// ===================================================================== our engine: 1. notice the surge

function watchForSurges(world, side, arrivals) {
  const { windowMin, p, minOrders } = world.data.detector;
  for (const a of arrivals) side.recent.push({ at: a.placedAt, zone: a.zone });
  while (side.recent.length && side.recent[0].at <= world.now - windowMin) side.recent.shift();
  world.data.stores.forEach((_, s) => {
    const count = side.recent.reduce((n, r) => n + (r.zone === s), 0);
    const normal = (normalPerHour(world, s) / 60) * windowMin * (world.rain ? world.data.rainUplift : 1);
    const alarm = side.alarms[s];
    if (!alarm) {
      if (count >= minOrders && poissonTail(count, normal) < p) {
        if (!surgeOn(side)) side.stages = {};
        side.alarms[s] = { since: world.now, count, normal, calmSince: null };
        markStage(world, side, "detected");
        addLog(world, side, "surge", `Surge detected at ${storeName(world, s)}: ${count} orders in ${windowMin} minutes, normally ${Math.max(1, Math.round(normal))}`, s);
      }
      return;
    }
    alarm.count = count;
    alarm.normal = normal;
    // Demand must stay calm for 3 minutes, or a short lull would send the borrowed riders home too early.
    if (count > Math.max(3, normal * 3)) alarm.calmSince = null;
    else if (alarm.calmSince === null) alarm.calmSince = world.now;
    if (alarm.calmSince !== null && world.now - alarm.calmSince >= 3 && waitingAt(side, s) <= 4) {
      side.alarms[s] = null;
      addLog(world, side, "calm", `Surge over at ${storeName(world, s)}. Borrowed riders go home`, s);
    }
  });
}

export const waitingAt = (side, s) => {
  const store = side.stores[s];
  return store.queue.length + store.ready.length + store.pickers.reduce((n, p) => n + (p.order !== null), 0);
};

const surgeOn = (side) => side.alarms.some(Boolean);

/** Notes the first time, and how often, our engine did something about the surge now running. */
function markStage(world, side, name) {
  if (!surgeOn(side)) return;
  const stage = (side.stages[name] ??= { at: world.now, count: 0 });
  stage.count++;
}

// ===================================================================== our engine: 2. estimate and choose a store

/** When each rider who works from this store will next be standing in it. */
function riderFreeTimes(world, side, s) {
  const times = [];
  for (const rider of side.riders) {
    if (rider.base !== s || rider.status === "off" || (world.rain && rider.stopsInRain)) continue;
    times.push(world.now + minutesUntilBack(world, side, rider, s));
  }
  return times;
}

function minutesUntilBack(world, side, rider, s) {
  if (rider.status === "idle") return 0;
  let min = 0, here = null;     // null: still on the way, so only the rest of this ride counts
  if (rider.status === "handover") {
    min += Math.max(0, rider.until - world.now);
    here = side.orders[rider.stops[0]];
  }
  const ahead = rider.status === "handover" ? rider.stops.slice(1) : rider.stops;
  for (const id of ahead) {
    min += rideMin(world, here ? travelKm(world, here, side.orders[id]) : kmLeft(rider)) + S.handoverMin;
    here = side.orders[id];
  }
  return min + rideMin(world, here ? travelKm(world, here, world.data.stores[s]) : kmLeft(rider));
}

/** When this rider reaches each door on the trip, and then a store. The same sum as above, stop by stop. */
export function arrivalTimes(world, side, rider) {
  const stops = [];
  let at = world.now, here = null;
  rider.stops.forEach((id, i) => {
    const door = side.orders[id];
    if (i === 0 && rider.status === "handover") at -= S.handoverMin - Math.max(0, rider.until - world.now);
    else at += rideMin(world, here ? travelKm(world, here, door) : kmLeft(rider));
    stops.push({ order: id, x: door.x, y: door.y, at });
    at += S.handoverMin;
    here = door;
  });
  const store = world.data.stores[rider.base];
  return { stops, store: rider.base, backAt: at + rideMin(world, here ? travelKm(world, here, store) : kmLeft(rider)) };
}

/**
 * Plays the store forward: 4 pickers work down the list, and each rider takes up to 3 bags
 * as soon as both rider and bag are there. Returns when each order would be ready and leave.
 * Every estimate the engine makes comes from here, so they all agree with each other.
 */
function planStore(world, side, s, queue, extraRider = null, expectedOrders = 0) {
  const store = side.stores[s];
  const { pickMin } = world.data.stores[s];
  const free = store.pickers.map((p) => (p.order === null ? world.now : Math.max(world.now, p.doneAt)));
  const jobs = store.ready.map((id) => ({ id, readyAt: world.now }));
  for (const p of store.pickers) if (p.order !== null) jobs.push({ id: p.order, readyAt: Math.max(world.now, p.doneAt) });
  const pick = (id) => { const i = indexOfMin(free); free[i] += pickMin; jobs.push({ id, readyAt: free[i] }); };
  for (const id of queue) pick(id);
  for (let i = 0; i < expectedOrders; i++) pick(null);
  // The tightest deadline leaves first, exactly as the real dispatcher would do it.
  for (const job of jobs) job.deadline = job.id === null ? job.readyAt + S.targetMin : side.orders[job.id].placedAt + side.orders[job.id].due;
  jobs.sort((a, b) => a.deadline - b.deadline);

  const riders = riderFreeTimes(world, side, s);
  if (extraRider !== null) riders.push(extraRider);
  const slow = world.rain ? S.rain.travelFactor : 1;
  const bagsPerTrip = side.method === "nearest" || (side.method === "engine" && !side.plan.group) ? 1 : S.maxPerTrip;
  let left = jobs.slice();
  while (left.length) {
    if (!riders.length) { for (const job of left) { job.leaveAt = world.now + 60; job.onTrip = 1; } break; }
    const r = indexOfMin(riders);
    const leaveAt = Math.max(riders[r], left.reduce((t, job) => Math.min(t, job.readyAt), Infinity));
    const trip = [], rest = [];
    for (const job of left) (trip.length < bagsPerTrip && job.readyAt <= leaveAt ? trip : rest).push(job);
    for (const job of trip) { job.leaveAt = leaveAt; job.onTrip = trip.length; }
    const ride = trip[0].id === null ? 4 * slow : directMin(world, side.orders[trip[0].id], s);
    riders[r] = leaveAt + 2 * ride + S.handoverMin + (trip.length - 1) * (E.legMin * slow + S.handoverMin);
    left = rest;
  }
  return jobs;
}

const directMin = (world, order, s) => rideMin(world, travelKm(world, world.data.stores[s], order));

/** Sharing a trip means some customers wait while another door is served. Allow for half of it. */
function arrivalFrom(world, job, order, s) {
  const share = ((job.onTrip - 1) / 2) * (E.legMin * (world.rain ? S.rain.travelFactor : 1) + S.handoverMin);
  return job.leaveAt + directMin(world, order, s) + S.handoverMin + share;
}

/**
 * Finds a place in this store's picking list. If the order can still be on time, it takes the latest
 * place that achieves that without breaking anybody's deadline. Otherwise it joins the end.
 */
function placeInQueue(world, side, s, order) {
  const queue = side.stores[s].queue;
  const lateBefore = new Set();
  for (const job of planStore(world, side, s, queue)) {
    if (arrivalFrom(world, job, side.orders[job.id], s) > side.orders[job.id].placedAt + side.orders[job.id].due) lateBefore.add(job.id);
  }
  let last = null;
  for (let position = queue.length; position >= 0; position--) {
    const trial = queue.slice();
    trial.splice(position, 0, order.id);
    const jobs = planStore(world, side, s, trial);
    let mine = null, harmsSomeone = false;
    for (const job of jobs) {
      const other = side.orders[job.id];
      const arrives = arrivalFrom(world, job, other, s);
      if (job.id === order.id) mine = { position, readyAt: job.readyAt, leaveAt: job.leaveAt, arrives };
      else if (arrives > other.placedAt + other.due && !lateBefore.has(job.id)) harmsSomeone = true;
    }
    if (position === queue.length) last = mine;
    if (harmsSomeone && position < queue.length) break;      // moving further forward only harms more
    if (mine.arrives - order.placedAt <= S.targetMin - E.targetBufferMin) return mine;
  }
  return last;
}

function turnAway(world, side, order, options, best) {
  order.why = { at: world.now, options, chosen: null, factor: "turnedAway", best: best.eta, bestStore: best.store };
  if (world.now - side.turnedAwayLogged > 3) {
    side.turnedAwayLogged = world.now;
    addLog(world, side, "away", `Turning orders away near ${storeName(world, order.zone)}: the best estimate is ${Math.round(best.eta)} minutes`, order.zone);
  }
  loseOrder(world, side, order, "turnedAway");
}

/** Estimates are made before the next customers order. In a surge that makes them too hopeful for orders that are late anyway. */
const estimatePad = (side, eta) => (surgeOn(side) && eta > S.targetMin - E.targetBufferMin ? E.surgePadMin : 0);

/** What a store looked like when an order was placed. Kept so the page can explain the choice; no decision reads it. */
const storeFacts = (side, s, order) => ({
  surge: side.alarms[s] !== null, waiting: waitingAt(side, s), free: idleRidersAt(side, s).length, riders: ridersBasedAt(side, s),
  stock: order.items.map(([product]) => side.stores[s].stock[product]),
});

function chooseStore(world, side, order) {
  const options = [];
  world.data.stores.forEach((store, s) => {
    const km = distance(store, order);
    if (km > E.maxStoreKm) return;
    const facts = storeFacts(side, s, order);
    if (world.closed[s]) return options.push({ store: s, km, out: "closed", ...facts });
    const missing = missingItem(side.stores[s], order);
    if (missing >= 0) return options.push({ store: s, km, out: "stock", missing, ...facts });
    const ride = directMin(world, order, s);
    const place = placeInQueue(world, side, s, order);
    // From the moment the bag is packed until it is at the door.
    const packedMin = Math.max(ride + S.handoverMin, place.arrives - place.readyAt);
    options.push({
      store: s, km, out: packedMin > S.spoilMin[order.cold] ? "spoils" : null, position: place.position, eta: place.arrives - order.placedAt,
      pickAt: place.readyAt - order.placedAt, riderWait: place.leaveAt - place.readyAt, ride, packedMin, ...facts,
    });
  });
  options.sort((a, b) => a.km - b.km);
  let usable = options.filter((o) => !o.out);
  // If ice cream cannot stay cold from anywhere, the store that is there first does its best.
  if (!usable.length) usable = options.filter((o) => o.out === "spoils").sort((a, b) => a.eta - b.eta).slice(0, 1);
  if (!usable.length) {
    const reason = options.some((o) => o.out === "stock") ? "stock" : "closed";
    order.why = { at: world.now, options, chosen: null, factor: reason };
    return loseOrder(world, side, order, reason);
  }
  const nearest = usable[0];
  const canBeOnTime = (o) => o.eta <= S.targetMin - E.targetBufferMin + 1e-9;
  const surging = (o) => side.alarms[o.store] !== null;
  const fastest = usable.reduce((a, b) => (b.eta < a.eta ? b : a));
  let chosen = nearest, factor = options[0] === nearest ? "nearest" : options[0].out;
  if (canBeOnTime(fastest)) {
    const calmAndOnTime = usable.find((o) => canBeOnTime(o) && !surging(o));
    if (!canBeOnTime(nearest) && nearest.eta - fastest.eta > E.clearlyFasterMin) { chosen = fastest; factor = "faster"; }
    else if (surging(nearest) && calmAndOnTime) { chosen = calmAndOnTime; factor = "spare"; }
  } else {
    // No store can make 15 minutes. Pickers at the surging store are the bottleneck, so its list is kept
    // for orders that can still be on time. This one goes where it costs other customers the least.
    const calm = usable.filter((o) => !surging(o));
    const offered = calm.length ? calm : usable;
    const best = offered.reduce((a, b) => (b.eta < a.eta ? b : a));
    if (side.plan.promises && !order.accepted && best.eta > E.turnAwayMin) return turnAway(world, side, order, options, best);
    const cost = (o) => o.eta + E.lateRideWeight * o.ride + E.lateQueueWeight * (o.pickAt - world.data.stores[o.store].pickMin);
    const least = offered.filter((o) => o === best || !side.plan.promises || o.eta <= E.turnAwayMin).reduce((a, b) => (cost(b) < cost(a) ? b : a));
    for (const o of offered) o.harm = cost(o);           // for the explanation only
    if (least !== nearest) { chosen = least; factor = "leastHarm"; }
  }

  const onTime = canBeOnTime(chosen);
  order.due = onTime ? S.targetMin : Math.max(E.lateDueMin, chosen.eta + E.promisePadMin);
  order.promise = side.plan.promises && !onTime ? Math.max(S.targetMin, Math.ceil(chosen.eta + E.promisePadMin + estimatePad(side, chosen.eta))) : S.targetMin;
  order.why = { at: world.now, options, chosen: chosen.store, nearest: options[0].store, factor };
  joinStore(side, order, chosen.store, chosen.position);
}

// ===================================================================== our engine: 3. pick in step with riders

function nextToPick(world, side, s) {
  const queue = side.stores[s].queue;
  if (side.orders[queue[0]].cold === "ambient") return 0;
  const jobs = new Map(planStore(world, side, s, queue).map((job) => [job.id, job]));
  // Skip ice cream or milk that would only stand on the counter. The picker takes the next order instead.
  return queue.findIndex((id) => {
    const order = side.orders[id], job = jobs.get(id);
    const wouldStand = job.leaveAt - job.readyAt > 0.5;
    return !wouldStand || arrivalFrom(world, job, order, s) - job.readyAt <= S.spoilMin[order.cold] - E.freshSpareMin;
  });
}

// ===================================================================== our engine: 4. choose the trip

/**
 * Tries every trip of 1 to 3 bags in every delivery sequence and returns the best one, or null
 * if the rider should wait a moment for a bag that is nearly picked.
 */
function bestTrip(world, side, s) {
  const { now } = world;
  const start = world.data.stores[s];
  const store = side.stores[s];
  const bags = store.ready.map((id) => ({ id, readyAt: now }));
  const freeTimes = riderFreeTimes(world, side, s).sort((a, b) => a - b);
  const beingPicked = store.pickers.filter((p) => p.order !== null);
  for (const p of beingPicked) if (p.doneAt - now <= E.holdMin) bags.push({ id: p.order, readyAt: p.doneAt });
  bags.sort((a, b) => side.orders[a.id].placedAt - side.orders[b.id].placedAt);
  bags.splice(24);                                     // the oldest 24 are plenty; keeps the search under 2,400 groups

  // If these bags do not go now, when would a rider next come for them? Riders ahead take 2 bags each on average.
  const nextRider = Math.min(15, (freeTimes[Math.max(1, Math.ceil(bags.length / 2))] ?? now + 15) - now);
  // With a rider for every bag a rider's time costs nothing. The longer the pile, the more it costs.
  const ridersSoon = freeTimes.filter((t) => t - now <= 3).length;
  const pile = store.ready.length + beingPicked.length + store.queue.length;
  const minuteCost = E.riderMinuteCost * Math.min(1, Math.max(0, pile - ridersSoon) / 4);

  const info = bags.map((bag, index) => {
    const order = side.orders[bag.id];
    const pickedAt = order.pickedAt ?? bag.readyAt;
    const fromStore = rideMin(world, travelKm(world, start, order));
    const alone = bag.readyAt + fromStore + S.handoverMin;
    return {
      ...bag, index, order, pickedAt, fromStore,
      keepsPromise: alone - order.placedAt <= order.promise, staysFresh: alone - pickedAt <= S.spoilMin[order.cold],
      ifLater: worth(order, alone + nextRider, pickedAt),
    };
  });
  const ride = info.map((a) => info.map((b) => rideMin(world, travelKm(world, a.order, b.order))));
  let best = null, tried = 0;
  const consider = (group) => {
    const leaveAt = Math.max(now, ...group.map((b) => b.readyAt));
    for (const sequence of SEQUENCES[group.length]) {
      tried++;
      let t = leaveAt, last = null, value = 0, gain = 0, onTime = 0, spare = Infinity, ok = true;
      for (const i of sequence) {
        const { index, order, fromStore, pickedAt, keepsPromise, staysFresh, ifLater } = group[i];
        t += (last === null ? fromStore : ride[last.index][index]) + S.handoverMin;
        last = group[i];
        // Nobody joins a trip that would break another customer's promise or spoil their food.
        const breaksPromise = keepsPromise && t - order.placedAt > order.promise;
        const spoils = staysFresh && t - pickedAt > S.spoilMin[order.cold];
        if (group.length > 1 && (breaksPromise || spoils)) { ok = false; break; }
        // Orders near the 30-minute limit gain weight, so nobody waits for ever.
        const worthNow = worth(order, t, pickedAt) + 0.6 * Math.max(0, (now - order.placedAt - 18) / 10);
        value += worthNow;
        if (t - order.placedAt <= S.targetMin) onTime++;
        if (staysFresh) spare = Math.min(spare, S.spoilMin[order.cold] - (t - pickedAt));
        gain += worthNow - E.urgency * ifLater;      // what is lost if this order takes the next rider instead
      }
      if (!ok) continue;
      const minutes = t - now + last.fromStore;
      const score = gain - minuteCost * minutes;
      if (!best || score > best.score) best = { ids: sequence.map((i) => group[i].id), leaveAt, minutes, score, onTime, spare, worthIt: value >= minuteCost * minutes };
    }
  };
  for (let a = 0; a < info.length; a++) {
    consider([info[a]]);
    for (let b = a + 1; b < info.length; b++) {
      consider([info[a], info[b]]);
      for (let c = b + 1; c < info.length; c++) consider([info[a], info[b], info[c]]);
    }
  }
  store.hold = null;
  if (best.leaveAt > now + 1e-9) {
    const waitingFor = best.ids.find((id) => side.orders[id].state === "picking");
    store.hold = { type: "nearlyPicked", order: waitingFor, until: best.leaveAt };
    return null;
  }
  const oldest = Math.max(...best.ids.map((id) => now - side.orders[id].placedAt));
  const mustGo = best.onTime > 0 || oldest >= E.lateRescueMin || best.spare < E.freshSpareMin;
  // A lone late order can wait for company, and it does not get the last riders in the store:
  // the next order may still be on time.
  const lastRiders = surgeOn(side) && idleRidersAt(side, s).length <= E.reserveRiders;
  if (!mustGo && (!best.worthIt || lastRiders)) {
    store.hold = { type: lastRiders ? "reserve" : "company", order: best.ids[0] };
    return null;
  }
  return { ids: best.ids, why: {
    rule: "engine", tried, bags: store.ready.length, minutes: best.minutes, ridersSoon,
    arrivals: tripArrivals(world, side, s, best.ids), aloneMinutes: best.ids.length > 1 ? separateMinutes(world, side, s, best.ids) : null,
  } };
}

/** What a delivery is worth: about 1 on time, less when late, less again if the food is spoiled. Sooner is slightly better. */
function worth(order, deliveredAt, pickedAt) {
  const age = deliveredAt - order.placedAt;
  const spoiled = deliveredAt - pickedAt > S.spoilMin[order.cold];
  return (age <= S.targetMin ? 1 : E.lateValue) - 0.005 * age - (spoiled ? E.spoiledCost : 0);
}

/** Age of each order when it reaches the door, for the explanation. */
function tripArrivals(world, side, s, ids) {
  let t = world.now, here = world.data.stores[s];
  return ids.map((id) => {
    const order = side.orders[id];
    t += rideMin(world, travelKm(world, here, order)) + S.handoverMin;
    here = order;
    return t - order.placedAt;
  });
}

const separateMinutes = (world, side, s, ids) => ids.reduce((sum, id) => sum + 2 * directMin(world, side.orders[id], s) + S.handoverMin, 0);

// ===================================================================== our engine: 5. share riders between stores

/** Orders likely to join this store soon. Lets riders set off before the bags pile up. */
function expectedOrders(world, side, s) {
  const alarm = side.alarms[s];
  if (!alarm || alarm.calmSince !== null) return 0;
  const perMin = alarm.count / world.data.detector.windowMin;
  return Math.min(12, Math.round(perMin * E.lookAheadMin * 0.5));   // about half stay; the rest go to other stores
}

/**
 * What one more rider is worth at this store if they arrive at a given time, counted in on-time orders.
 * Plays the store forward with and without them and compares what the deliveries are worth.
 */
function riderWorth(world, side, s, arriveAt) {
  const queue = side.stores[s].queue, extra = expectedOrders(world, side, s);
  if (!extra && !waitingAt(side, s)) return 0;
  const total = (jobs) => jobs.reduce((sum, job) => {
    if (job.id === null) return sum + Math.max(0, 1 - (job.leaveAt - job.readyAt) / 6);   // a coming order, on time if it waits little
    const order = side.orders[job.id];
    return sum + worth(order, arrivalFrom(world, job, order, s), order.pickedAt ?? job.readyAt);
  }, 0);
  return total(planStore(world, side, s, queue, arriveAt, extra)) - total(planStore(world, side, s, queue, null, extra));
}

/** Riders a store must keep: enough for its own expected orders, and never fewer than keepAtDonor. */
function ridersToKeep(world, side, s) {
  if (world.closed[s]) return side.stores[s].ready.length;
  const { samples } = world.data;
  const meanKm = (samples[s].meanKm ??= samples[s].reduce((sum, [x, y]) => sum + travelKm(world, world.data.stores[s], { x, y }), 0) / samples[s].length);
  const tripMin = 2 * rideMin(world, meanKm) + S.handoverMin;
  const ordersPerMin = (normalPerHour(world, s) / 60) * (world.rain ? world.data.rainUplift : 1);
  return Math.max(E.keepAtDonor, Math.ceil(ordersPerMin * tripMin * E.donorCaution));
}

const ridersBasedAt = (side, s) => side.riders.reduce((n, r) => n + (r.base === s && r.status !== "off"), 0);

function shareRiders(world, side) {
  if (world.now - side.lastShare < E.shareEveryMin - 1e-9) return;
  side.lastShare = world.now;
  if (!surgeOn(side) || !side.plan.borrow) {
    for (const rider of side.riders) {
      const needed = side.stores[rider.at ?? 0].ready.length > 0;
      if (rider.status === "idle" && rider.at !== rider.home && !needed && !world.closed[rider.home]) {
        sendToStore(world, rider, rider.home, { type: "home", text: `The surge is over, so this rider goes home to ${storeName(world, rider.home)}` });
      }
    }
    if (!closedStoreHasIdleRiders(world, side) || !side.plan.borrow) return;
  }
  for (let moves = 0; moves < 6; moves++) {
    let best = null;
    world.data.stores.forEach((from, d) => {
      const idle = idleRidersAt(side, d);
      if (idle.length <= (world.closed[d] ? side.stores[d].ready.length : E.keepAtDonor)) return;
      if (side.alarms[d] || ridersBasedAt(side, d) <= ridersToKeep(world, side, d)) return;
      world.data.stores.forEach((to, s) => {
        const km = distance(from, to);
        if (s === d || world.closed[s] || km > E.maxStoreKm) return;
        const saved = riderWorth(world, side, s, world.now + rideMin(world, travelKm(world, from, to)));
        if (saved >= E.worthMoving && (!best || saved > best.saved)) best = { d, s, saved, km: travelKm(world, from, to), rider: idle[0], idle: idle.length };
      });
    });
    if (!best) return;
    const { d, s, saved, km, rider, idle } = best;
    sendToStore(world, rider, s, { type: "borrowed", from: d, to: s, saved, ride: rideMin(world, km), idle, waiting: waitingAt(side, s) });
    logMove(world, side, d, s);
  }
}

const closedStoreHasIdleRiders = (world, side) => side.riders.some((r) => r.status === "idle" && world.closed[r.at]);

/** One log line per pair of stores every few minutes, counting riders, instead of one line per rider. */
function logMove(world, side, from, to) {
  const key = `${from}-${to}`;
  const line = side.log.findLast((l) => l.key === key && world.now - l.now < 3);
  const riders = (line?.riders ?? 0) + 1;
  const text = `${plural(riders, "rider")} sent from ${storeName(world, from)} to ${storeName(world, to)}`;
  if (line) { line.riders = riders; line.text = text; } else addLog(world, side, "move", text, to, { key, riders });
  markStage(world, side, "borrowed");
}

/** After the last drop: go back, or go where this rider rescues the most orders. */
function chooseNextStore(world, side, rider) {
  const { data } = world;
  if (!side.plan.borrow) return sendToStore(world, rider, rider.home, { type: "home", text: `Goes back to ${storeName(world, rider.home)}. This plan does not lend riders` });
  const baseClosed = world.closed[rider.base];
  if (!surgeOn(side) && !baseClosed) {
    const goal = world.closed[rider.home] ? rider.base : rider.home;
    return sendToStore(world, rider, goal, { type: "home", text: `No surge is running, so this rider goes back to ${storeName(world, goal)}` });
  }
  const mayLeave = baseClosed || side.alarms[rider.base] || ridersBasedAt(side, rider.base) > ridersToKeep(world, side, rider.base);
  const options = [];
  data.stores.forEach((store, s) => {
    const km = distance(rider, store);
    if (world.closed[s] || (s !== rider.base && (km > E.maxStoreKm || !mayLeave))) return;
    const ride = rideMin(world, travelKm(world, store, rider));
    const base = rider.base;
    rider.base = -1;                      // leave this rider out while we measure what they would add
    const saved = riderWorth(world, side, s, world.now + ride);
    rider.base = base;
    options.push({ store: s, ride, saved });
  });
  if (!options.length) return sendToStore(world, rider, rider.home, { type: "home", text: "No open store nearby, so this rider goes home" });
  const home = options.find((o) => o.store === rider.base) ?? null;
  const top = options.reduce((a, b) => (b.saved > a.saved ? b : a));
  const goes = !home || top.saved - home.saved >= E.worthMoving ? top : home;
  if (goes.store !== rider.base && goes.store !== rider.home) logMove(world, side, rider.base, goes.store);
  sendToStore(world, rider, goes.store, { type: "next", to: goes.store, from: rider.base, options: options.sort((a, b) => b.saved - a.saved).slice(0, 4), stays: goes === home });
}

// ===================================================================== areas: the result, drawn as hexagons

/**
 * Which store serves each hexagon. Nothing here decides anything: every order has already been sent.
 * While we shift orders, a hexagon belongs to the store that received most of its orders in the last
 * 5 minutes. Without recent orders, or for a method that never shifts, it belongs to the nearest open store.
 */
function updateAreas(world, side) {
  const shifting = side.method === "engine" && side.plan.shift;
  const received = shifting ? recentOrdersByArea(world, side) : new Map();
  side.areas.forEach((area, hex) => {
    const nearest = world.storesNear[hex].find((s) => !world.closed[s]) ?? area.store;
    const counts = received.get(hex);
    let store = nearest;
    if (counts) {
      const most = Math.max(...counts.values());
      const leaders = [...counts.keys()].filter((s) => counts.get(s) === most);
      // In a tie the present store keeps the area, so boundaries do not flicker.
      store = leaders.includes(area.store) ? area.store : leaders.includes(nearest) ? nearest : leaders[0];
    }
    if (store === area.store) return;
    const name = world.data.areaNames?.[hex];
    addLog(world, side, "area", `${name ? `${name} area` : "One area"} moved from ${storeName(world, area.store)} to ${storeName(world, store)}`, store, { hex, from: area.store });
    if (side.alarms[area.store]) markStage(world, side, "moved");
    side.areas[hex] = { store, from: area.store, changedAt: world.now };
  });
}

function recentOrdersByArea(world, side) {
  const received = new Map();
  for (let i = side.orders.length - 1; i >= 0 && side.orders[i].placedAt > world.now - world.data.detector.windowMin; i--) {
    const { hex, store } = side.orders[i];
    if (store === null || world.closed[store]) continue;
    if (!received.has(hex)) received.set(hex, new Map());
    received.get(hex).set(store, (received.get(hex).get(store) ?? 0) + 1);
  }
  return received;
}

/** What an order placed in this hexagon now would be told by each nearby store. Changes nothing. */
export function estimateArea(world, side, hex) {
  const place = middleOf(world.data.hexagons[hex]);
  const order = { id: side.orders.length, ...place, items: [], cold: "ambient", placedAt: world.now, due: S.targetMin, promise: S.targetMin };
  const mayInsert = side.method === "engine" && side.plan.shift;
  side.orders.push(order);                 // the planner looks orders up by number, so it has to be in the list for a moment
  const options = world.storesNear[hex].filter((s) => s === side.areas[hex].store || distance(world.data.stores[s], place) <= E.maxStoreKm).map((s) => {
    if (world.closed[s]) return { store: s, out: "closed" };
    const queue = side.stores[s].queue;
    if (mayInsert) { const eta = placeInQueue(world, side, s, order).arrives - world.now; return { store: s, out: null, eta: eta + estimatePad(side, eta) }; }
    const job = planStore(world, side, s, [...queue, order.id]).find((j) => j.id === order.id);
    return { store: s, out: null, eta: arrivalFrom(world, job, order, s) - world.now };
  });
  side.orders.pop();
  return options;
}

// ===================================================================== scores

/**
 * The same yardstick for every method. On time means delivered within 15 minutes of ordering, whatever
 * we promised. Lost orders count as failures. An order still open after 15 minutes has already failed.
 */
export function scoreSide(world, side, { from = 0, to = Infinity, zone = null } = {}) {
  const out = { placed: 0, decided: 0, onTime: 0, delivered: 0, spoiled: 0, lost: { cancelled: 0, stock: 0, turnedAway: 0, closed: 0 }, lostTotal: 0, waiting: 0, onRoad: 0, accepted: 0, kept: 0 };
  const times = [];
  for (const order of side.orders) {
    if (order.placedAt < from || order.placedAt >= to || (zone !== null && order.zone !== zone)) continue;
    out.placed++;
    if (order.state === "delivered") {
      const took = order.endedAt - order.placedAt;
      times.push(took);
      out.delivered++;
      out.decided++;
      if (took <= S.targetMin + 1e-9) out.onTime++;
      if (order.spoiled) out.spoiled++;
      out.accepted++;
      if (took <= order.promise + 1e-9) out.kept++;
    } else if (order.state === "lost") {
      out.lost[order.lostTo]++;
      if (order.accepted) out.accepted++;
      out.lostTotal++;
      out.decided++;
    } else {
      if (order.leftAt === null) out.waiting++; else out.onRoad++;
      if (world.now - order.placedAt > S.targetMin) out.decided++;
    }
  }
  times.sort((a, b) => a - b);
  out.onTimeShare = out.decided ? out.onTime / out.decided : null;
  out.keptShare = out.accepted ? out.kept / out.accepted : null;    // delivered by the time we promised
  out.averageMin = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
  out.slowest10Min = times.length ? times[Math.min(times.length - 1, Math.ceil(times.length * 0.9) - 1)] : null;
  out.idleRiders = side.riders.reduce((n, r) => n + (r.status === "idle"), 0);
  out.ridersOnShift = side.riders.reduce((n, r) => n + (r.status !== "off"), 0);
  out.idleShare = side.shiftMin ? side.idleMin / side.shiftMin : 0;
  out.perTrip = side.trips ? side.ordersOnTrips / side.trips : null;
  return out;
}

// ===================================================================== copies: replay a side, test a plan

/** The same evening under another method: replays every order and every change the judge made. */
export function replaySide(world, method) {
  const copy = createWorld(world.data, { seed: world.seed, methods: [method], plan: world.startPlan });
  for (const event of world.events) {
    while (copy.tick < event.tick) stepWorld(copy);
    applyEvent(copy, event);
  }
  while (copy.tick < world.tick) stepWorld(copy);
  return copy.sides[0];
}

/**
 * Copies the live state of our engine for a what-if run. The copy must not know the real future, so it
 * draws fresh orders and uses only what the detector has measured: surge size now, normal length.
 */
export function copyForPlan(world, planKey, seed) {
  const live = world.sides.find((side) => side.method === "engine");
  const copy = {
    ...world, seed, events: [], closed: world.closed.slice(),
    demand: world.data.stores.map((_, s) => newDemandStream(seed, s, world.data.samples[s].length)),
    surges: live.alarms.map((alarm, s) => {
      if (!alarm || alarm.calmSince !== null) return null;
      const perMin = alarm.count / Math.min(world.data.detector.windowMin, Math.max(1, world.now - alarm.since + 2));
      const size = Math.min(S.surge.maxSize, Math.max(1, (perMin * 60) / normalPerHour(world, s)));
      return { start: alarm.since - S.surge.buildMin, size };
    }),
    sides: [structuredClone(live)],
  };
  copy.sides[0].plan = { key: planKey, ...PLANS[planKey] };
  return copy;
}

/** Scores orders that were still open when the copy was made, plus everything placed since, up to a last moment if one is given. */
export function scorePlan(copy, startedAt, placedBefore = Infinity) {
  const side = copy.sides[0];
  const relevant = side.orders.filter((o) => o.endedAt === null || o.endedAt > startedAt);
  return scoreSide(copy, { ...side, orders: relevant }, { to: placedBefore });
}
