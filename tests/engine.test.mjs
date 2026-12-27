/* Run with:  node --test tests/ */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyEvent, copyForPlan, createWorld, distance, poissonTail, replaySide, rideMin, scorePlan, scoreSide, SETTINGS, stepWorld,
} from "../source/engine.js";
import { CHEMBUR, data, runScenario } from "./scenario.mjs";

const ALL = ["nearest", "simple", "engine"];
const OPEN_STATES = ["queued", "picking", "ready", "out"];
const near = (a, b, slack = 1e-6) => Math.abs(a - b) <= slack;

/** Everything that must be true after every single step, for every method. */
function checkRules(world) {
  for (const side of world.sides) {
    const seenAt = new Map();                       // order id -> the one place that holds it
    const hold = (id, place) => {
      assert.ok(!seenAt.has(id), `order ${id} is in two places: ${seenAt.get(id)} and ${place}`);
      seenAt.set(id, place);
    };
    side.stores.forEach((store, s) => {
      assert.ok(store.stock.every((n) => n >= 0), `${side.method}: stock below zero at store ${s}`);
      store.queue.forEach((id) => hold(id, "queued"));
      store.ready.forEach((id) => hold(id, "ready"));
      store.pickers.forEach((p) => { if (p.order !== null) hold(p.order, "picking"); });
    });
    for (const rider of side.riders) {
      assert.ok(rider.stops.length <= SETTINGS.maxPerTrip, "trip has more than 3 orders");
      rider.stops.forEach((id) => hold(id, "out"));
      if (rider.trip) {
        assert.ok(rider.trip.orders.length >= 1 && rider.trip.orders.length <= SETTINGS.maxPerTrip);
        for (const id of rider.trip.orders) {
          const order = side.orders[id];
          assert.ok(order.pickedAt !== null && order.pickedAt <= rider.trip.leftAt + 1e-9, `order ${id} left before it was picked`);
        }
      } else assert.equal(rider.stops.length, 0);
      if (rider.status === "idle") assert.ok(distance(rider, data.stores[rider.at]) < 1e-6, "an idle rider must be standing in a store");
      // A rider can never jump: one step moves them at most one step's ride.
      const before = rider.testPosition;
      if (before) assert.ok(rideMin({ rain: false }, distance(before, rider)) <= SETTINGS.stepMin + 1e-6, `${rider.name} moved too far in one step`);
      Object.defineProperty(rider, "testPosition", { value: { x: rider.x, y: rider.y }, configurable: true, enumerable: false });
    }
    const open = new Set(side.open);
    assert.equal(open.size, side.open.length);
    for (const order of side.orders) {
      if (open.has(order.id)) {
        assert.ok(OPEN_STATES.includes(order.state));
        assert.equal(seenAt.get(order.id), order.state, `order ${order.id} says ${order.state}`);
      } else {
        assert.ok(order.state === "delivered" || order.state === "lost", `order ${order.id} is closed but ${order.state}`);
        assert.ok(!seenAt.has(order.id), `finished order ${order.id} is still held somewhere`);
      }
    }
  }
}

const orderFacts = (side) => side.orders.map((o) => [o.id, o.placedAt, o.x, o.y, o.zone, o.items]);
const outcome = (side) => side.orders.map((o) => [o.id, o.state, o.store, o.leftAt, o.endedAt, o.rider]);

for (const [name, options] of Object.entries({
  "20x": { surge: 20 }, "25x in heavy rain": { surge: 25, rain: true }, "a normal evening": { surge: 1 },
})) {
  test(`the rules hold at every step: ${name}`, () => {
    const { world, all } = runScenario({ seed: 3, ...options, check: checkRules });
    world.sides.forEach((side, i) => {
      const scored = side.orders.filter((o) => o.placedAt < 60);
      assert.ok(scored.every((o) => (o.state === "delivered") !== (o.state === "lost")), "every order ends in exactly one state");
      assert.ok(scored.every((o) => (o.state === "lost") === (o.lostTo !== null)));
      assert.equal(all[i].delivered + all[i].lostTotal, all[i].placed);
      assert.equal(Object.values(all[i].lost).reduce((a, b) => a + b), all[i].lostTotal);
    });
  });
}

test("the same seed gives the same result, another seed does not", () => {
  const run = (seed) => runScenario({ seed, surge: 20 }).world.sides.map(outcome);
  assert.deepEqual(run(5), run(5));
  assert.notDeepEqual(run(5), run(6));
});

test("every side receives identical orders", () => {
  const { world } = runScenario({ seed: 8, surge: 25, rain: true });
  assert.ok(world.sides[0].orders.length > 200);
  assert.deepEqual(orderFacts(world.sides[0]), orderFacts(world.sides[1]));
  assert.deepEqual(orderFacts(world.sides[0]), orderFacts(world.sides[2]));
});

test("stock adds up: what left the shelf is what was delivered or is on its way", () => {
  const { world } = runScenario({ seed: 4, surge: 25 });
  for (const side of world.sides) {
    const gone = data.stores.map((s, i) => s.stock.map((n, p) => n - side.stores[i].stock[p]));
    for (const order of side.orders) {
      if (order.state === "lost") continue;
      for (const [product, qty] of order.items) gone[order.store][product] -= qty;
    }
    assert.ok(gone.flat().every((n) => n === 0));
  }
});

test("a closed store receives no new orders, and works again after reopening", () => {
  const world = createWorld(data, { seed: 2, methods: ALL });
  const run = (min) => { for (let i = 0; i < min * 10; i++) { stepWorld(world); checkRules(world); } };
  run(5);
  applyEvent(world, { type: "surge", store: CHEMBUR, size: 20 });
  run(6);
  applyEvent(world, { type: "closed", store: CHEMBUR, closed: true });
  const closedAt = world.now;
  for (const side of world.sides) assert.equal(side.stores[CHEMBUR].queue.length, 0, "orders not started must leave a closed store");
  run(10);
  for (const side of world.sides) {
    const wrong = side.orders.filter((o) => o.placedAt > closedAt && o.store === CHEMBUR);
    assert.equal(wrong.length, 0, `${side.method} sent orders to a closed store`);
  }
  applyEvent(world, { type: "closed", store: CHEMBUR, closed: false });
  const reopenedAt = world.now;
  run(8);
  for (const side of world.sides) assert.ok(side.orders.some((o) => o.placedAt > reopenedAt && o.store === CHEMBUR));
});

test("closing every store loses orders but breaks nothing", () => {
  const world = createWorld(data, { seed: 2, methods: ALL });
  for (let i = 0; i < 100; i++) stepWorld(world);
  data.stores.forEach((_, store) => applyEvent(world, { type: "closed", store, closed: true }));
  for (let i = 0; i < 200; i++) { stepWorld(world); checkRules(world); }
  for (const side of world.sides) assert.ok(scoreSide(world, side).lost.closed > 0);
});

for (const seed of [21, 22, 23]) {
  test(`any control, pressed at any time, keeps the rules (random presses, set ${seed})`, () => {
    let state = seed;
    const roll = (n) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return Math.floor((state / 0x7fffffff) * n) % n; };
    const world = createWorld(data, { seed, methods: ALL });
    for (let tick = 0; tick < 900; tick++) {
      if (roll(12) === 0) {
        const store = roll(8);
        const event = [
          { type: "surge", store, size: 1 + roll(25) }, { type: "rain", on: roll(2) === 1 },
          { type: "closed", store, closed: roll(2) === 1 }, { type: "plan", plan: ["batching", "borrow", "full"][roll(3)] },
        ][roll(4)];
        applyEvent(world, event);
        checkRules(world);
      }
      stepWorld(world);
      checkRules(world);
    }
    for (const [i, method] of ALL.entries()) assert.deepEqual(outcome(replaySide(world, method)), outcome(world.sides[i]), "a replay must match the live run");
  });
}

test("our engine borrows riders only from stores that keep at least 2, and sends them home", () => {
  let moves = 0;
  const { world } = runScenario({ seed: 6, surge: 20, methods: ["engine"], check: (w) => {
    const side = w.sides[0];
    for (const rider of side.riders) {
      if (rider.why?.type !== "borrowed" || rider.why.seen) continue;
      rider.why.seen = true;
      moves++;
      assert.ok(rider.why.idle - 1 >= SETTINGS.engine.keepAtDonor, "a donor store was left with fewer than 2 idle riders");
    }
  } });
  assert.ok(moves > 0, "expected some borrowed riders at 20x");
  for (let i = 0; i < 600; i++) stepWorld(world);
  assert.ok(world.sides[0].riders.every((r) => r.base === r.home), "riders must be home an hour after the surge");
});

test("turned-away orders were never accepted, and only the full plan turns orders away", () => {
  const full = runScenario({ seed: 9, surge: 25, rain: true, methods: ["engine"] });
  assert.ok(full.all[0].lost.turnedAway > 0);
  for (const o of full.world.sides[0].orders) {
    if (o.lostTo === "turnedAway") assert.ok(!o.accepted && o.why.best > SETTINGS.engine.turnAwayMin);
  }
  for (const plan of ["batching", "borrow"]) {
    assert.equal(runScenario({ seed: 9, surge: 25, rain: true, methods: ["engine"], plan }).all[0].lost.turnedAway, 0);
  }
});

test("the detector finds a 20x surge quickly and stays quiet on a normal evening", () => {
  const { world } = runScenario({ seed: 1, surge: 20, methods: ["engine"] });
  const alarm = world.sides[0].log.find((l) => l.kind === "surge" && l.store === CHEMBUR);
  assert.ok(alarm.now > 5 && alarm.now < 10, `detected at minute ${alarm.now}`);
  const calm = runScenario({ seed: 1, surge: 1, methods: ["engine"] });
  assert.equal(calm.world.sides[0].log.filter((l) => l.kind === "surge").length, 0);
  assert.ok(near(poissonTail(1, 1), 1 - Math.exp(-1)) && near(poissonTail(7, 1), 8.324e-5, 1e-7));
});

test("testing a plan never touches the live evening or peeks at its future orders", () => {
  const world = createWorld(data, { seed: 12 });
  const run = (w, min) => { for (let i = 0; i < min * 10; i++) stepWorld(w); };
  run(world, 5);
  applyEvent(world, { type: "surge", store: CHEMBUR, size: 20 });
  run(world, 8);
  const before = JSON.stringify(world.sides);
  const copies = ["batching", "borrow", "full"].map((plan) => copyForPlan(world, plan, 777));
  copies.forEach((copy) => { for (let i = 0; i < 300; i++) { stepWorld(copy); checkRules(copy); } });
  assert.equal(JSON.stringify(world.sides), before);
  assert.deepEqual(orderFacts(copies[0].sides[0]), orderFacts(copies[2].sides[0]), "all three plans must face the same orders");
  copies.forEach((copy) => assert.ok(scorePlan(copy, world.now).placed > 50));
  const seen = world.orderCount;
  run(world, 30);
  assert.notDeepEqual(orderFacts(world.sides[1]).slice(seen, seen + 40), orderFacts(copies[0].sides[0]).slice(seen, seen + 40));
});
