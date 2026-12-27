/*
 * Searches for good values of SETTINGS.engine on seeds 1 to 20 only.
 *
 * Run:  node tests/tune.mjs [seconds] [search number]
 *
 * It prints suggestions; a person copies the ones worth having into engine.js. The published
 * benchmark uses seeds 1001 to 1040, which this script never sees.
 */
import { SETTINGS } from "../source/engine.js";
import { createPool } from "./pool.mjs";

const seconds = Number(process.argv[2] ?? 50);
let state = Number(process.argv[3] ?? 1) * 7919;
const random = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; };

const RANGES = {
  clearlyFasterMin: [0, 3], targetBufferMin: [0.4, 2], promisePadMin: [1, 3], lateDueMin: [24, 32],
  lateValue: [0.15, 0.5], spoiledCost: [0.2, 0.9], freshSpareMin: [0, 4], urgency: [0.4, 1], riderMinuteCost: [0.005, 0.04],
  holdMin: [0, 2], legMin: [1.5, 3.5], shareEveryMin: [0.3, 1], worthMoving: [0.2, 1.5], lookAheadMin: [3, 12],
  reserveRiders: [1, 3.99], lateRescueMin: [18, 26], donorCaution: [1, 3], lateRideWeight: [0, 3], lateQueueWeight: [0, 3],
};
const SCENARIOS = [15, 20, 25].flatMap((surge) => [false, true].map((rain) => ({ surge, rain })));

/** On-time delivery is the goal. Lost orders, spoiled food and slow deliveries take a little away. */
function goodness(results) {
  let onTime = 0, lost = 0, spoiled = 0, minutes = 0;
  for (const { all: [a] } of results) { onTime += a.onTime / a.placed; lost += a.lostTotal / a.placed; spoiled += a.spoiled / a.placed; minutes += a.averageMin; }
  const n = results.length;
  return { score: (100 * (onTime - 0.25 * lost - 0.5 * spoiled) - 0.2 * minutes) / n, onTime: (100 * onTime) / n, lost: (100 * lost) / n, spoiled: (100 * spoiled) / n, minutes: minutes / n };
}

const pool = createPool();
async function evaluate(settings, seeds) {
  const jobs = SCENARIOS.flatMap((s) => seeds.map((seed) => ({ ...s, seed, methods: ["engine"], settings })));
  return goodness(await pool.run(jobs));
}
const seedsTo = (n) => Array.from({ length: n }, (_, i) => i + 1);
const show = (r) => Object.entries(r).map(([k, v]) => `${k} ${v.toFixed(2)}`).join("  ");

const pick = (name) => {
  const [low, high] = RANGES[name];
  const value = low + (high - low) * random();
  return name === "reserveRiders" ? Math.floor(value) : Number(value.toFixed(3));
};
const started = performance.now();
const current = Object.fromEntries(Object.keys(RANGES).map((k) => [k, SETTINGS.engine[k]]));
const tried = [{ settings: current, ...(await evaluate(current, seedsTo(8))) }];
// Half the trials change a few values of the best so far, half start somewhere new.
while (performance.now() - started < (seconds * 0.75) * 1000) {
  const base = tried.reduce((a, b) => (b.score > a.score ? b : a)).settings;
  const settings = { ...base };
  const chance = random() < 0.7 ? 0.2 : 1;
  for (const name of Object.keys(RANGES)) if (random() < chance) settings[name] = pick(name);
  tried.push({ settings, ...(await evaluate(settings, seedsTo(8))) });
}
tried.sort((a, b) => b.score - a.score);
console.log(`${tried.length} settings tried on seeds 1 to 8. Best few and the current ones on seeds 1 to 20:`);
for (const settings of [current, ...tried.slice(0, 5).map((t) => t.settings)]) {
  console.log("\n" + show(await evaluate(settings, seedsTo(20))));
  console.log(settings === current ? "  current settings" : "  " + JSON.stringify(settings));
}
await pool.close();
