/*
 * How good is the what-if? Run:  node tests/whatif.mjs
 *
 * Stops 24 evenings in the middle of a 20x surge, asks the what-if what the running rules will achieve in
 * the next 20 minutes, and then plays on to see. Uses seeds 1 to 6 only, never the benchmark evenings.
 */
import { applyEvent, createWorld, scorePlan, stepWorld } from "../source/engine.js";
import { compareStrategies, MINUTES_AHEAD, STRATEGIES } from "../source/whatif.js";
import { CHEMBUR, data } from "./scenario.mjs";

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length, now = STRATEGIES.findIndex((s) => s.key === "full"), errors = [];
for (const rain of [false, true]) for (const minute of [12, 20]) {
  const rows = [];
  for (let seed = 1; seed <= 6; seed++) {
    const world = createWorld(data, { seed, methods: ["engine"] }), side = world.sides[0];
    while (world.tick < minute * 10) {
      if (world.tick === 50) { applyEvent(world, { type: "surge", store: CHEMBUR, size: 20 }); if (rain) applyEvent(world, { type: "rain", on: true }); }
      stepWorld(world);
    }
    const steps = compareStrategies(world);
    let step;
    do step = steps.next(); while (!step.done);
    const from = world.now, until = from + MINUTES_AHEAD;
    while (world.now < until || side.open.some((id) => side.orders[id].placedAt < until)) stepWorld(world);
    const real = scorePlan(world, from, until);
    rows.push({ guess: step.value.results[now].onTime, real: (100 * real.onTime) / real.placed });
  }
  errors.push(...rows.map((r) => r.guess - r.real));
  console.log(`${rain ? "rain" : "dry "}  ${minute - 5} minutes into the surge: ${mean(rows.map((r) => r.guess)).toFixed(0)}% on time expected, ${mean(rows.map((r) => r.real)).toFixed(0)}% in the end`);
}
console.log(`Off by ${mean(errors.map(Math.abs)).toFixed(1)} points on average, ${Math.max(...errors.map(Math.abs)).toFixed(0)} at most. Bias ${mean(errors).toFixed(1)} points.`);
