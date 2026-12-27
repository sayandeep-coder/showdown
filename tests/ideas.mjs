/*
 * What does each idea add, and how do the stores help each other? Writes source/ideas.json for the page.
 *
 * Run:  node tests/ideas.mjs
 *
 * Uses the same 40 evenings as tests/benchmark.mjs, so every number on the page belongs together. The
 * first step is then exactly the benchmark's nearest rider and the last step exactly its engine. The
 * script stops if they are not. Nothing is tuned here: the settings were fixed on seeds 1 to 20.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createPool } from "./pool.mjs";

const benchmark = JSON.parse(readFileSync(new URL("../source/benchmark.json", import.meta.url), "utf8"));
const [first, last] = benchmark.seeds, SEEDS = Array.from({ length: last - first + 1 }, (_, i) => first + i);
const STEPS = {
  none: { shift: false, borrow: false, group: false },
  orders: { shift: true, borrow: false, group: false },
  riders: { shift: true, borrow: true, group: false },
  group: { shift: true, borrow: true, group: true },
  pack: "full",                              // packing in step with the riders, plus the early no to orders that would take too long
};
const names = Object.keys(STEPS), SITUATIONS = benchmark.scenarios.map(({ surge, rain }) => ({ surge, rain }));

const pool = createPool();
const runs = await pool.run(SITUATIONS.flatMap((s) => names.flatMap((step) => SEEDS.map((seed) => ({ ...s, seed, plan: STEPS[step], methods: ["engine"] })))));
await pool.close();

const mean = (list, digits = 2) => Number((list.reduce((a, b) => a + b, 0) / list.length).toFixed(digits));
const situations = SITUATIONS.map((s, i) => {
  const of = (step) => runs.slice((i * names.length + names.indexOf(step)) * SEEDS.length).slice(0, SEEDS.length);
  const measure = (f) => Object.fromEntries(names.map((step) => [step, mean(of(step).map(f))]));
  const help = (key) => mean(of("pack").map((r) => r.help[0][key]).filter((v) => v !== null));
  return {
    ...s,
    onTime: measure((r) => (100 * r.all[0].onTime) / r.all[0].placed),
    spoiled: measure((r) => (100 * r.all[0].spoiled) / r.all[0].placed),
    coldStoodMin: measure((r) => r.help[0].coldStoodMin),
    near: help("near"), elsewhere: help("elsewhere"), moved: help("moved"), noticedMin: help("noticedMin"), estimatedMin: help("estimatedMin"), tookMin: help("tookMin"),
  };
});

situations.forEach(({ onTime, spoiled }, i) => {
  const { nearest, engine } = benchmark.scenarios[i].methods;
  for (const [step, method] of [["none", nearest], ["pack", engine]]) {
    if (onTime[step] !== method.onTime.mean || spoiled[step] !== method.spoiled.mean) throw new Error(`Step "${step}" is not the benchmark's result. Run tests/benchmark.mjs first.`);
  }
});
writeFileSync(new URL("../source/ideas.json", import.meta.url), JSON.stringify({ about: "Built by tests/ideas.mjs on the benchmark evenings.", seeds: [first, last], evenings: SEEDS.length, situations }));
for (const { surge, rain, ...s } of situations) console.log(`${surge}x ${rain ? "rain" : "dry "}`, JSON.stringify(s));
