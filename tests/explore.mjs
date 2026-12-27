/*
 * Two questions the page does not answer. Run:  node tests/explore.mjs
 *
 *   1  What does each switch on the page add when it is on alone?
 *   2  Does the result survive if rides are longer than we assume? OpenStreetMap streets say they are.
 *
 * Uses the 40 benchmark evenings, like every number in the README. It changes nothing.
 */
import { createPool } from "./pool.mjs";
import { readFileSync } from "node:fs";

const SEEDS = Array.from({ length: 40 }, (_, i) => 1001 + i);
const { roadFactor } = JSON.parse(readFileSync(new URL("../source/map_data.json", import.meta.url), "utf8"));
const OFF = { group: false, borrow: false, shift: false };
const SWITCHES = [["Group the orders", { ...OFF, group: true }], ["Share the riders", { ...OFF, borrow: true }], ["Share the orders", { ...OFF, shift: true }]];

const pool = createPool();
async function onTime(options) {
  const runs = await pool.run([false, true].flatMap((rain) => SEEDS.map((seed) => ({ seed, surge: 20, rain, ...options }))));
  const mean = (list, i) => (list.reduce((sum, r) => sum + (100 * r.all[i].onTime) / r.all[i].placed, 0) / list.length).toFixed(1).padStart(6);
  return runs[0].all.map((_, i) => `${mean(runs.slice(0, SEEDS.length), i)} dry ${mean(runs.slice(SEEDS.length), i)} rain`).join("   ");
}
console.log("Orders on time, %, 20x surge at Chembur, only one switch on");
for (const [name, plan] of SWITCHES) console.log(name.padEnd(26), await onTime({ plan, methods: ["engine"] }));
console.log(`\nIf the road is ${roadFactor.median} times the straight line, not 1.4`);
console.log("Nearest rider, our engine ", await onTime({ roadFactor: roadFactor.median, methods: ["nearest", "engine"] }));
await pool.close();
