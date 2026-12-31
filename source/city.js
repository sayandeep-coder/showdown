/*
 * city.js: the real streets under the simulation, and the way through them.
 *
 * All positions are kilometres east and north of the average store position, as in engine.js.
 *
 * The engine measures every ride along these streets. This file finds the way a bike would take, so the
 * page can draw it on a road and not over the rooftops. It never changes a time or a decision.
 */

const DETOUR = [1, 1.05, 1.15, 1.4];      // riders prefer big roads: a side street counts as 1.4 times as long
const GRID_KM = 0.25;

export function buildCity(map) {
  const unit = map.unitKm;
  const lines = (list) => list.map((flat) => unpackLine(flat, unit));
  const network = buildNetwork(map, unit);
  return {
    ...network,
    motorways: pathOf(lines(map.motorways)),
    rail: pathOf(lines(map.rail)),
    rivers: pathOf(lines(map.rivers)),
    water: pathOf(map.water.flatMap(lines), true),
  };
}

/** Lines are stored as whole-number steps from point to point. */
function unpackLine(flat, unit) {
  const points = new Float32Array(flat.length);
  let x = 0, y = 0;
  for (let i = 0; i < flat.length; i += 2) {
    x += flat[i]; y += flat[i + 1];
    points[i] = x * unit; points[i + 1] = y * unit;
  }
  return points;
}

function pathOf(lines, closed = false) {
  const path = new Path2D();
  for (const points of lines) {
    path.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) path.lineTo(points[i], points[i + 1]);
    if (closed) path.closePath();
  }
  return path;
}

// ===================================================================== the road network

function buildNetwork(map, unit) {
  const places = unpackLine(map.nodes, unit);
  const count = places.length / 2;
  const edges = { from: [], to: [], cost: [], shape: [] };
  const roads = map.roads.map((flat, kind) => {
    const shapes = [];
    for (let i = 0, a = 0; i < flat.length;) {
      a += flat[i];
      const b = a + flat[i + 1], bends = flat[i + 2];
      const shape = [places[2 * a], places[2 * a + 1]];
      for (let j = i + 3; j < i + 3 + 2 * bends; j += 2) shape.push(shape.at(-2) + flat[j] * unit, shape.at(-1) + flat[j + 1] * unit);
      shape.push(places[2 * b], places[2 * b + 1]);
      i += 3 + 2 * bends;
      edges.from.push(a); edges.to.push(b); edges.shape.push(shape); edges.cost.push(lengthOf(shape) * DETOUR[kind]);
      shapes.push(shape);
    }
    return pathOf(shapes);
  });

  // For every junction, the list of roads that meet there.
  const first = new Int32Array(count + 1);
  for (const node of [...edges.from, ...edges.to]) first[node + 1]++;
  for (let i = 0; i < count; i++) first[i + 1] += first[i];
  const fill = first.slice(), meeting = new Int32Array(first[count]);
  edges.from.forEach((a, e) => { meeting[fill[a]++] = e; meeting[fill[edges.to[e]]++] = e; });

  const grid = new Map();
  for (let i = 0; i < count; i++) {
    const key = cellKey(places[2 * i], places[2 * i + 1]);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  }
  return { roads, places, edges, first, meeting, grid, search: newSearch(count) };
}

function lengthOf(points) {
  let km = 0;
  for (let i = 2; i < points.length; i += 2) km += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
  return km;
}

const cellKey = (x, y) => Math.floor(x / GRID_KM) * 1000 + Math.floor(y / GRID_KM);

function nearestJunction(city, x, y) {
  let best = -1, bestKm = Infinity;
  for (let ring = 0; ring < 12; ring++) {
    // One more ring after the first find, because a neighbour cell can hold a closer junction.
    if (best >= 0 && bestKm < (ring - 1) * GRID_KM) break;
    for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
      for (const node of city.grid.get(cellKey(x + i * GRID_KM, y + j * GRID_KM)) ?? []) {
        const km = Math.hypot(city.places[2 * node] - x, city.places[2 * node + 1] - y);
        if (km < bestKm) { best = node; bestKm = km; }
      }
    }
  }
  return best;
}

// ===================================================================== shortest way (A*)

/** Working memory, reused by every search. "seen" holds the number of the search that last touched a junction. */
const newSearch = (count) => ({
  number: 0, seen: new Int32Array(count), done: new Int32Array(count), km: new Float32Array(count), via: new Int32Array(count),
  heapNode: [], heapKm: [],
});

function push(search, node, km) {
  const { heapNode, heapKm } = search;
  let i = heapNode.length;
  heapNode.push(node); heapKm.push(km);
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (heapKm[up] <= km) break;
    heapNode[i] = heapNode[up]; heapKm[i] = heapKm[up]; i = up;
  }
  heapNode[i] = node; heapKm[i] = km;
}

function pop(search) {
  const { heapNode, heapKm } = search;
  const top = heapNode[0], node = heapNode.pop(), km = heapKm.pop(), size = heapNode.length;
  if (!size) return top;
  let i = 0;
  for (;;) {
    let down = 2 * i + 1;
    if (down >= size) break;
    if (down + 1 < size && heapKm[down + 1] < heapKm[down]) down++;
    if (heapKm[down] >= km) break;
    heapNode[i] = heapNode[down]; heapKm[i] = heapKm[down]; i = down;
  }
  heapNode[i] = node; heapKm[i] = km;
  return top;
}

/** The streets between two places, as points with the distance covered at each one. */
export function findRoute(city, x0, y0, x1, y1) {
  const { places, edges, first, meeting, search } = city;
  const start = nearestJunction(city, x0, y0), goal = nearestJunction(city, x1, y1);
  const n = ++search.number, gx = places[2 * goal], gy = places[2 * goal + 1];
  const ahead = (node) => Math.hypot(places[2 * node] - gx, places[2 * node + 1] - gy);
  search.heapNode.length = search.heapKm.length = 0;
  search.seen[start] = n; search.km[start] = 0; search.via[start] = -1;
  push(search, start, ahead(start));
  while (search.heapNode.length) {
    const node = pop(search);
    if (node === goal) break;
    if (search.done[node] === n) continue;
    search.done[node] = n;
    for (let i = first[node]; i < first[node + 1]; i++) {
      const e = meeting[i], other = edges.from[e] === node ? edges.to[e] : edges.from[e];
      const km = search.km[node] + edges.cost[e];
      if (search.seen[other] === n && search.km[other] <= km) continue;
      search.seen[other] = n; search.km[other] = km; search.via[other] = e;
      push(search, other, km + ahead(other));
    }
  }

  const points = [gx, gy];                 // walked backwards from the goal, then turned round
  for (let node = goal; node !== start && search.seen[goal] === n;) {
    const e = search.via[node], shape = edges.shape[e], forwards = edges.to[e] === node;
    if (forwards) for (let i = shape.length - 4; i >= 0; i -= 2) points.push(shape[i], shape[i + 1]);
    else for (let i = 2; i < shape.length; i += 2) points.push(shape[i], shape[i + 1]);
    node = forwards ? edges.from[e] : edges.to[e];
  }
  joinRoad(points, x1, y1);
  const turned = [];
  for (let i = points.length - 2; i >= 0; i -= 2) turned.push(points[i], points[i + 1]);
  joinRoad(turned, x0, y0);
  return withDistances([x0, y0, ...turned, x1, y1]);
}

/** A door is rarely at a junction. Join the first road where it passes the door, not at its end. */
function joinRoad(points, x, y) {
  if (points.length < 4) return;
  const [ax, ay, bx, by] = points, dx = bx - ax, dy = by - ay;
  const share = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  points[0] = ax + dx * share; points[1] = ay + dy * share;
}

function withDistances(points) {
  const at = new Float32Array(points.length / 2);
  for (let i = 1; i < at.length; i++) at[i] = at[i - 1] + Math.hypot(points[2 * i] - points[2 * i - 2], points[2 * i + 1] - points[2 * i - 1]);
  return { points, at, km: at[at.length - 1] };
}

/** The place this far along a route. */
export function placeOn(route, km) {
  const { points, at } = route;
  let low = 0, high = at.length - 1;
  while (high - low > 1) { const mid = (low + high) >> 1; if (at[mid] <= km) low = mid; else high = mid; }
  const share = Math.max(0, Math.min(1, (km - at[low]) / (at[high] - at[low] || 1)));
  return { x: points[2 * low] + (points[2 * high] - points[2 * low]) * share, y: points[2 * low + 1] + (points[2 * high + 1] - points[2 * low + 1]) * share };
}

// ===================================================================== drawing

const DRY = { land: "#b7c4c6", water: "#8ba8b4", street: "#c6d1d2", road: "#dbe4e4", motorway: "#d5dfdf", rail: "#75888e" };
const WET = { land: "#7f9299", water: "#5d7b89", street: "#8da0a6", road: "#aebdc1", motorway: "#a4b4b9", rail: "#4c5f66" };
const PAPER = { land: "#fff", water: "#a9c9d6", street: "#e6ecec", road: "#d2dcdc", motorway: "#c3cfd1", rail: "#93a3a8" };

/** Draws land, water, streets and railways. The canvas must already be set to kilometres. look: wet or not, or "paper". */
export function drawCity(ctx, city, scale, wet) {
  const colour = wet === "paper" ? PAPER : wet ? WET : DRY, px = 1 / scale;
  const stroke = (path, width, style) => { ctx.lineWidth = width * px; ctx.strokeStyle = style; ctx.stroke(path); };
  const grow = Math.max(0.55, Math.min(3, scale / 85));      // roads get wider as the map comes closer
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.fillStyle = colour.water;
  ctx.fill(city.water, "evenodd");
  stroke(city.rivers, 1.5 * grow, colour.water);
  stroke(city.roads[3], 0.9 * grow, colour.street);
  stroke(city.roads[2], 1.7 * grow, colour.road);
  stroke(city.roads[1], 2.4 * grow, colour.road);
  stroke(city.roads[0], 3.4 * grow, colour.road);
  stroke(city.motorways, 3.4 * grow, colour.motorway);
  stroke(city.rail, 1.1 * grow, colour.rail);
}
export const landColour = (wet) => (wet ? WET : DRY).land;

// ===================================================================== hexagons and their edges

/** Each edge knows the one or two hexagons beside it. A boundary runs where those two have different stores. */
export function buildHexagons(hexagons) {
  const corners = [];
  const cornerNumber = ([x, y]) => {       // neighbours share corners, apart from rounding
    const i = corners.findIndex((c) => Math.hypot(c[0] - x, c[1] - y) < 0.01);
    return i >= 0 ? i : corners.push([x, y]) - 1;
  };
  const edges = new Map();
  const shapes = hexagons.map(({ outline }, hex) => {
    const ring = outline.map(cornerNumber);
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], key = `${Math.min(a, b)}-${Math.max(a, b)}`;
      if (!edges.has(key)) edges.set(key, { a: corners[a], b: corners[b], beside: [] });
      edges.get(key).beside.push(hex);
    });
    return outline;
  });
  return { shapes, edges: [...edges.values()] };
}

export function hexagonAt(shapes, x, y) {
  return shapes.findIndex((ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}
