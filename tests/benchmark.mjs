/*
 * The published comparison. Run:  node tests/benchmark.mjs
 *
 * Seeds 1001 to 1040 were not used while building or tuning the engine. Results go to
 * source/benchmark.json, including the measures and situations where our engine does worse.
 */
import { writeFileSync } from "node:fs";
import { SETTINGS } from "../source/engine.js";
import { createPool } from "./pool.mjs";
import { CHEMBUR, data } from "./scenario.mjs";

const SEEDS = Array.from({ length: 40 }, (_, i) => 1001 + i);
const METHODS = ["nearest", "simple", "eta", "engine"], NEAREST = 0, ETA = 2, OURS = 3;
const SCENARIOS = [15, 20, 25].flatMap((surge) => [false, true].map((rain) => ({ surge, rain })));

const MEASURES = {
  onTime: (r, i) => (100 * r.all[i].onTime) / r.all[i].placed,
  onTimeSurgeArea: (r, i) => (100 * r.zone[i].onTime) / r.zone[i].placed,
  onTimeOtherAreas: (r, i) => (100 * (r.all[i].onTime - r.zone[i].onTime)) / (r.all[i].placed - r.zone[i].placed),
  averageMin: (r, i) => r.all[i].averageMin,
  slowest10Min: (r, i) => r.all[i].slowest10Min,
  lost: (r, i) => (100 * r.all[i].lostTotal) / r.all[i].placed,
  lostCancelled: (r, i) => (100 * r.all[i].lost.cancelled) / r.all[i].placed,
  lostStock: (r, i) => (100 * r.all[i].lost.stock) / r.all[i].placed,
  lostTurnedAway: (r, i) => (100 * r.all[i].lost.turnedAway) / r.all[i].placed,
  spoiled: (r, i) => (100 * r.all[i].spoiled) / r.all[i].placed,
  idleRiders: (r, i) => 100 * r.all[i].idleShare,
  perTrip: (r, i) => r.all[i].perTrip,
  keptPromise: (r, i) => 100 * r.all[i].keptShare,
  peakWaiting: (r, i) => r.peak[i],
};

const round = (x, d = 2) => Number(x.toFixed(d));
const quantile = (sorted, q) => { const at = (sorted.length - 1) * q, low = Math.floor(at); return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low); };

/** Average over the runs, plus the range that holds the middle 80% of them. */
function summarise(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return { mean: round(values.reduce((a, b) => a + b, 0) / values.length), low: round(quantile(sorted, 0.1)), high: round(quantile(sorted, 0.9)) };
}
const measureAll = (runs, i) => Object.fromEntries(Object.entries(MEASURES).map(([name, f]) => [name, summarise(runs.map((r) => f(r, i)))]));

const pool = createPool();
const started = performance.now();
const main = SCENARIOS.flatMap((s) => SEEDS.map((seed) => ({ ...s, seed, methods: METHODS })));
const plans = ["batching", "borrow"].flatMap((plan) => SCENARIOS.flatMap((s) => SEEDS.map((seed) => ({ ...s, seed, plan, methods: ["engine"] }))));
const stores = data.stores.flatMap((_, store) => SEEDS.map((seed) => ({ surge: 20, rain: false, store, seed, methods: METHODS })));
const results = await pool.run([...main, ...plans, ...stores]);
await pool.close();
const chunk = (start, index) => results.slice(start + index * SEEDS.length, start + (index + 1) * SEEDS.length);

const output = {
  about: "Built by tests/benchmark.mjs on seeds that were never used for tuning.",
  seeds: [SEEDS[0], SEEDS.at(-1)], runs: SEEDS.length, surgeStore: data.stores[CHEMBUR].name,
  settings: SETTINGS.engine,
  scenarios: SCENARIOS.map((s, k) => {
    const runs = chunk(0, k);
    return {
      ...s, ordersPerRun: round(runs.reduce((n, r) => n + r.all[0].placed, 0) / runs.length, 0),
      methods: Object.fromEntries(METHODS.map((m, i) => [m, measureAll(runs, i)])),
      onTimeByRun: Object.fromEntries(METHODS.map((m, i) => [m, runs.map((r) => round(MEASURES.onTime(r, i), 1))])),
      engineAhead: runs.filter((r) => MEASURES.onTime(r, OURS) > MEASURES.onTime(r, NEAREST)).length,
      engineAheadOfEta: runs.filter((r) => MEASURES.onTime(r, OURS) > MEASURES.onTime(r, ETA)).length,
    };
  }),
  plans: Object.fromEntries(["batching", "borrow"].map((plan, p) => [plan, SCENARIOS.map((s, k) => measureAll(chunk(main.length, p * SCENARIOS.length + k), 0))])),
  stores: data.stores.map((store, k) => {
    const runs = chunk(main.length + plans.length, k);
    return { name: store.name, onTime: Object.fromEntries(METHODS.map((m, i) => [m, summarise(runs.map((r) => MEASURES.onTime(r, i)))])) };
  }),
};
writeFileSync(new URL("../source/benchmark.json", import.meta.url), JSON.stringify(output));

const cell = (m) => `${m.mean.toFixed(1).padStart(5)} (${m.low.toFixed(0)}-${m.high.toFixed(0)})`.padEnd(15);
for (const s of output.scenarios) {
  console.log(`\n${s.surge}x${s.rain ? " with heavy rain" : ", dry"}: ${s.ordersPerRun} orders a run, our engine ahead in ${s.engineAhead} of ${SEEDS.length}`);
  console.log("  " + "".padEnd(18) + METHODS.map((m) => m.padEnd(15)).join(""));
  for (const name of Object.keys(MEASURES)) console.log("  " + name.padEnd(18) + METHODS.map((m) => cell(s.methods[m][name])).join(""));
}
console.log("\nOn time by plan, same scenarios");
for (const [plan, rows] of Object.entries(output.plans)) console.log("  " + plan.padEnd(10) + rows.map((r) => r.onTime.mean.toFixed(1).padStart(6)).join(""));
console.log("  full      " + output.scenarios.map((s) => s.methods.engine.onTime.mean.toFixed(1).padStart(6)).join(""));
console.log("\nOn time when a 20x surge hits each store, dry");
for (const s of output.stores) console.log("  " + s.name.padEnd(24) + METHODS.map((m) => cell(s.onTime[m])).join(""));
console.log(`\nWrote source/benchmark.json in ${((performance.now() - started) / 1000).toFixed(0)} seconds`);
