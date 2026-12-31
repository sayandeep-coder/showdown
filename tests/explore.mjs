/*
 * One question the page does not answer. Run:  node tests/explore.mjs
 *
 *   What does each switch on the live map add when it is on alone?
 *
 * Uses the 40 benchmark evenings, like every number in the README. It changes nothing.
 */
import { createPool } from "./pool.mjs";

const SEEDS = Array.from({ length: 40 }, (_, i) => 1001 + i);
const OFF = { group: false, borrow: false, shift: false };
const SWITCHES = [["None", OFF], ["Group the orders", { ...OFF, group: true }], ["Share the riders", { ...OFF, borrow: true }], ["Share the orders", { ...OFF, shift: true }]];

const pool = createPool();
console.log("Orders on time, %, 20x surge at Chembur, only one switch on");
for (const [name, plan] of SWITCHES) {
  const runs = await pool.run([false, true].flatMap((rain) => SEEDS.map((seed) => ({ seed, surge: 20, rain, plan, methods: ["engine"] }))));
  const mean = (list) => (list.reduce((sum, r) => sum + (100 * r.all[0].onTime) / r.all[0].placed, 0) / list.length).toFixed(1).padStart(6);
  console.log(name.padEnd(20), `${mean(runs.slice(0, SEEDS.length))} dry ${mean(runs.slice(SEEDS.length))} rain`);
}
await pool.close();
