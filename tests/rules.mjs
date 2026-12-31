/* What must always be true, shared by the test files. */
import assert from "node:assert/strict";
import { distance, rideMin, SETTINGS } from "../source/engine.js";
import { data } from "./scenario.mjs";

export const ALL = ["nearest", "simple", "eta", "engine"];
const OPEN_STATES = ["queued", "picking", "ready", "out"];
export const near = (a, b, slack = 1e-6) => Math.abs(a - b) <= slack;

/** Everything that must be true after every single step, for every method. */
export function checkRules(world) {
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

export const orderFacts = (side) => side.orders.map((o) => [o.id, o.placedAt, o.x, o.y, o.zone, o.items]);
export const outcome = (side) => side.orders.map((o) => [o.id, o.state, o.store, o.leftAt, o.endedAt, o.rider]);
