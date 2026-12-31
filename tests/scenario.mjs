/*
 * One benchmark run, shared by the tests, the tuning script and the benchmark.
 *
 * Orders placed between 18:30 and 19:30 are scored. The surge (and the rain, if any) starts at 18:35.
 * The clock then runs on until every scored order has been delivered or lost, so nothing is left out.
 */
import { readFileSync } from "node:fs";
import { applyEvent, buildRoads, createWorld, scoreSide, stepWorld } from "../source/engine.js";

const read = (file) => JSON.parse(readFileSync(new URL(`../source/${file}`, import.meta.url), "utf8"));
export const data = read("web_data.json");
data.roads = buildRoads(read("map_data.json"), data.stores);      // as on the page: every ride follows these streets
export const CHEMBUR = data.stores.findIndex((s) => s.name === "Chembur");
export const SCORED_MIN = 60;
const SURGE_AT_TICK = 50;

export function runScenario({ seed, surge = 20, rain = false, store = CHEMBUR, methods = ["nearest", "simple", "eta", "engine"], plan = "full", check = null }) {
  const world = createWorld(data, { seed, methods, plan });
  const stillOpen = () => world.sides.some((side) => side.open.some((id) => side.orders[id].placedAt < SCORED_MIN));
  const peak = world.sides.map(() => 0);      // most orders waiting in stores at one moment
  const moved = world.sides.map(() => 0), bases = world.sides.map((side) => side.riders.map((r) => r.base));      // riders who came to help
  while (world.now < SCORED_MIN || stillOpen()) {
    if (world.tick === SURGE_AT_TICK) {
      if (surge > 1) applyEvent(world, { type: "surge", store, size: surge });
      if (rain) applyEvent(world, { type: "rain", on: true });
    }
    stepWorld(world);
    world.sides.forEach((side, i) => { peak[i] = Math.max(peak[i], side.open.reduce((n, id) => n + (side.orders[id].leftAt === null), 0)); });
    world.sides.forEach((side, i) => side.riders.forEach((r, j) => {
      if (r.base !== bases[i][j] && r.base === store && r.home !== store) moved[i]++;
      bases[i][j] = r.base;
    }));
    if (check) check(world);
    if (world.now > 150) throw new Error(`seed ${seed}: orders still open after 150 minutes`);
  }
  return {
    world,
    all: world.sides.map((side) => scoreSide(world, side, { to: SCORED_MIN })),
    peak,
    zone: world.sides.map((side) => scoreSide(world, side, { to: SCORED_MIN, zone: store })),
    help: world.sides.map((side, i) => ({ moved: moved[i], ...helpGiven(side, store) })),
  };
}

/** How the other stores helped the busy one, how long cold bags stood in a store, and how good the estimates were. */
function helpGiven(side, store) {
  const orders = side.orders.filter((o) => o.placedAt < SCORED_MIN), near = orders.filter((o) => o.zone === store);
  const cold = orders.filter((o) => o.cold !== "ambient" && o.leftAt !== null), told = near.filter((o) => o.why?.options && o.state === "delivered" && o.placedAt >= SURGE_AT_TICK / 10);
  const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
  const alarm = side.log.find((entry) => entry.kind === "surge" && entry.store === store);
  return {
    near: near.length, elsewhere: near.filter((o) => o.store !== null && o.store !== store).length,
    coldStoodMin: mean(cold.map((o) => o.leftAt - o.pickedAt)),
    noticedMin: alarm ? alarm.now - SURGE_AT_TICK / 10 : null,
    estimatedMin: mean(told.map((o) => o.why.options.find((option) => option.store === o.why.chosen).eta)), tookMin: mean(told.map((o) => o.endedAt - o.placedAt)),
  };
}
