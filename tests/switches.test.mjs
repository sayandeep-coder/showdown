/* The buttons on the page. Each one must change the real simulation, and only what it says it changes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEvent, arrivalTimes, createWorld, distance, estimateArea, stepWorld } from "../source/engine.js";
import { checkRules, near, outcome } from "./rules.mjs";
import { CHEMBUR, data, runScenario } from "./scenario.mjs";

const OFF = { group: false, borrow: false, shift: false };

/** A surge and rain at Chembur with the given switches, checked after every step. */
function runSwitches(switches, { seed = 5, minutes = 45, each = () => {} } = {}) {
  const world = createWorld(data, { seed, methods: ["nearest", "engine"], plan: switches });
  for (let tick = 0; tick < minutes * 10; tick++) {
    if (tick === 50) applyEvent(world, { type: "surge", store: CHEMBUR, size: 20 });
    if (tick === 200) applyEvent(world, { type: "rain", on: true });
    stepWorld(world);
    checkRules(world);
    each(world);
  }
  return world;
}

test("with every switch off, our side is exactly the nearest-rider side", () => {
  for (const seed of [5, 6]) {
    const world = runSwitches(OFF, { seed });
    applyEvent(world, { type: "closed", store: CHEMBUR, closed: true });
    for (let i = 0; i < 100; i++) stepWorld(world);
    assert.deepEqual(outcome(world.sides[1]), outcome(world.sides[0]));
  }
});

test("Auto is exactly the engine that was benchmarked", () => {
  const auto = runSwitches({ ...OFF, auto: true }).sides[1], full = runSwitches("full").sides[1];
  assert.deepEqual(outcome(auto), outcome(full));
});

test("Group orders alone groups orders and does nothing else", () => {
  let most = 0;
  const side = runSwitches({ ...OFF, group: true }, { each: (w) => { for (const r of w.sides[1].riders) { most = Math.max(most, r.trip?.orders.length ?? 0); assert.equal(r.base, r.home); } } }).sides[1];
  assert.ok(most > 1 && most <= 3);
  for (const o of side.orders) if (o.store !== null) assert.equal(o.store, nearestTo(o));
});

test("Borrow riders alone moves riders and does nothing else, and sends them home when switched off", () => {
  let away = 0;
  const world = runSwitches({ ...OFF, borrow: true }, { each: (w) => { for (const r of w.sides[1].riders) { away += r.base !== r.home; assert.ok((r.trip?.orders.length ?? 1) === 1); } } });
  assert.ok(away > 0);
  for (const o of world.sides[1].orders) if (o.store !== null) assert.equal(o.store, nearestTo(o));
  applyEvent(world, { type: "switches", ...OFF });
  for (let i = 0; i < 600; i++) stepWorld(world);
  // Riders who stopped for the rain stay where they are until it eases.
  assert.ok(world.sides[1].riders.every((r) => r.base === r.home || r.status === "off"));
  applyEvent(world, { type: "rain", on: false });
  for (let i = 0; i < 300; i++) stepWorld(world);
  assert.ok(world.sides[1].riders.every((r) => r.base === r.home));
});

test("Shift areas alone sends orders to other stores and does nothing else", () => {
  const side = runSwitches({ ...OFF, shift: true }, { each: (w) => { for (const r of w.sides[1].riders) { assert.equal(r.base, r.home); assert.ok((r.trip?.orders.length ?? 1) === 1); } } }).sides[1];
  assert.ok(side.orders.filter((o) => o.zone === CHEMBUR && o.store !== null && o.store !== CHEMBUR).length > 20);
});

const nearestTo = (place) => data.stores.map((s, i) => [distance(s, place), i]).sort((a, b) => a[0] - b[0])[0][1];

test("a hexagon belongs to the store that received most of its orders in the last 5 minutes", () => {
  let moved = 0;
  const world = runSwitches({ ...OFF, auto: true }, { each: (w) => {
    const [today, ours] = w.sides;
    ours.areas.forEach((area, hex) => {
      const counts = data.stores.map((_, s) => ours.orders.filter((o) => o.hex === hex && o.store === s && o.placedAt > w.now - 5).length);
      const most = Math.max(...counts);
      if (most === 0) assert.equal(area.store, w.storesNear[hex][0]);
      else assert.equal(counts[area.store], most);
      moved += area.store !== w.storesNear[hex][0];
      assert.equal(today.areas[hex].store, w.storesNear[hex][0], "today's boundaries never move");
    });
  }, minutes: 30 });
  assert.ok(moved > 100);
  const changes = world.sides[1].log.filter((l) => l.kind === "area");
  assert.ok(changes.length > 5 && changes.every((l) => l.from !== l.store && l.text.startsWith("One area moved from ")));
});

test("the four stages follow real events, in a surge only", () => {
  const auto = runSwitches({ ...OFF, auto: true }).sides[1];
  const { detected, moved, borrowed, grouped } = auto.stages;
  assert.ok(near(detected.at, auto.log.find((l) => l.kind === "surge").now));
  assert.ok(auto.log.some((l) => l.kind === "area" && l.from === CHEMBUR && near(l.now, moved.at)));
  assert.ok(auto.log.some((l) => l.kind === "move" && near(l.now, borrowed.at)));
  assert.ok(grouped.at >= detected.at);
  const off = runSwitches(OFF).sides[1];
  assert.deepEqual(Object.keys(off.stages), ["detected"], "without our help a surge is only detected");
  assert.equal(runScenario({ seed: 1, surge: 1, methods: ["engine"] }).world.sides[0].stages, null);
});

test("asking for estimates changes nothing, and stopping a surge lets demand fade", () => {
  const world = runSwitches({ ...OFF, auto: true }, { minutes: 15 });
  const before = JSON.stringify(world.sides);
  for (const side of world.sides) for (let hex = 0; hex < data.hexagons.length; hex++) {
    for (const o of estimateArea(world, side, hex)) assert.ok(o.out || (o.eta > 4 && o.eta < 200), `estimate ${o.eta}`);
  }
  assert.equal(JSON.stringify(world.sides), before);
  applyEvent(world, { type: "surgeStop", store: CHEMBUR });
  const count = () => { const n = world.orderCount; for (let i = 0; i < 100; i++) stepWorld(world); return world.orderCount - n; };
  count();
  assert.ok(count() < 40);
});

test("the arrival times shown for a bike come true", () => {
  const world = runSwitches({ ...OFF, auto: true }, { minutes: 15 });
  const side = world.sides[1];
  const promised = side.riders.filter((r) => r.trip).flatMap((r) => arrivalTimes(world, side, r).stops);
  assert.ok(promised.length > 10);
  for (let i = 0; i < 400; i++) stepWorld(world);          // the rain that would slow them starts at minute 20
  let checked = 0;
  for (const { order, at } of promised) {
    if (at > 18) continue;
    checked++;
    assert.ok(Math.abs(side.orders[order].endedAt - 1.5 - at) < 0.65, `order ${order}: shown ${at}, came ${side.orders[order].endedAt - 1.5}`);
  }
  assert.ok(checked > 5);
});
