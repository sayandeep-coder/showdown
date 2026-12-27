/*
 * Two questions the benchmark does not answer. Run:  node tests/explore.mjs
 *
 *   1  What does each switch on the page add, alone and together?
 *   2  Does the result survive if rides are longer than we assume? OpenStreetMap streets say they are.
 *
 * This uses the tuning seeds 1 to 20, so the unseen benchmark seeds stay unseen. It changes nothing.
 */
import { createPool } from "./pool.mjs";
import { readFileSync } from "node:fs";

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const { roadFactor } = JSON.parse(readFileSync(new URL("../source/map_data.json", import.meta.url), "utf8"));
const OFF = { group: false, borrow: false, shift: false };
const SWITCHES = [["All off (nearest rider)", OFF], ["Group orders", { ...OFF, group: true }], ["Borrow riders", { ...OFF, borrow: true }],
  ["Shift areas", { ...OFF, shift: true }], ["All three", { group: true, borrow: true, shift: true }], ["Auto (full engine)", { ...OFF, auto: true }]];

const pool = createPool();
async function onTime(options) {
  const runs = await pool.run([false, true].flatMap((rain) => SEEDS.map((seed) => ({ seed, surge: 20, rain, ...options }))));
  const mean = (list, i) => (list.reduce((sum, r) => sum + (100 * r.all[i].onTime) / r.all[i].placed, 0) / list.length).toFixed(1).padStart(6);
  return runs[0].all.map((_, i) => `${mean(runs.slice(0, 20), i)} dry ${mean(runs.slice(20), i)} rain`).join("   ");
}
console.log("Orders on time, %, 20x surge at Chembur");
for (const [name, plan] of SWITCHES) console.log(name.padEnd(26), await onTime({ plan, methods: ["engine"] }));
console.log(`\nIf the road is ${roadFactor.median} times the straight line, not 1.4`);
console.log("Nearest rider, our engine ", await onTime({ roadFactor: roadFactor.median, methods: ["nearest", "engine"] }));
await pool.close();
