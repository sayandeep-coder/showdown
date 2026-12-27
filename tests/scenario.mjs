/*
 * One benchmark run, shared by the tests, the tuning script and the benchmark.
 *
 * Orders placed between 18:30 and 19:30 are scored. The surge (and the rain, if any) starts at 18:35.
 * The clock then runs on until every scored order has been delivered or lost, so nothing is left out.
 */
import { readFileSync } from "node:fs";
import { applyEvent, createWorld, scoreSide, stepWorld } from "../source/engine.js";

export const data = JSON.parse(readFileSync(new URL("../source/web_data.json", import.meta.url), "utf8"));
export const CHEMBUR = data.stores.findIndex((s) => s.name === "Chembur");
export const SCORED_MIN = 60;
const SURGE_AT_TICK = 50;

export function runScenario({ seed, surge = 20, rain = false, store = CHEMBUR, methods = ["nearest", "simple", "engine"], plan = "full", check = null }) {
  const world = createWorld(data, { seed, methods, plan });
  const stillOpen = () => world.sides.some((side) => side.open.some((id) => side.orders[id].placedAt < SCORED_MIN));
  const peak = world.sides.map(() => 0);      // most orders waiting in stores at one moment
  while (world.now < SCORED_MIN || stillOpen()) {
    if (world.tick === SURGE_AT_TICK) {
      if (surge > 1) applyEvent(world, { type: "surge", store, size: surge });
      if (rain) applyEvent(world, { type: "rain", on: true });
    }
    stepWorld(world);
    world.sides.forEach((side, i) => { peak[i] = Math.max(peak[i], side.open.reduce((n, id) => n + (side.orders[id].leftAt === null), 0)); });
    if (check) check(world);
    if (world.now > 150) throw new Error(`seed ${seed}: orders still open after 150 minutes`);
  }
  return {
    world,
    all: world.sides.map((side) => scoreSide(world, side, { to: SCORED_MIN })),
    peak,
    zone: world.sides.map((side) => scoreSide(world, side, { to: SCORED_MIN, zone: store })),
  };
}
