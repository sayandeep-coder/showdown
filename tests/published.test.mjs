/* The numbers on the page must belong together: one set of evenings, one result for one question. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file) => readFileSync(new URL(`../source/${file}`, import.meta.url), "utf8");
const benchmark = JSON.parse(read("benchmark.json")), ideas = JSON.parse(read("ideas.json"));

test("the ideas are measured on the benchmark evenings, and start and end at its results", () => {
  assert.deepEqual(ideas.seeds, benchmark.seeds);
  assert.equal(ideas.evenings, benchmark.runs);
  assert.equal(ideas.situations.length, benchmark.scenarios.length);
  ideas.situations.forEach((s, i) => {
    const { surge, rain, methods } = benchmark.scenarios[i];
    assert.deepEqual([s.surge, s.rain], [surge, rain]);
    assert.equal(s.onTime.none, methods.nearest.onTime.mean);
    assert.equal(s.onTime.pack, methods.engine.onTime.mean);
    assert.equal(s.spoiled.pack, methods.engine.spoiled.mean);
  });
});

test("the evening on the page is one of them, and the closest to their average", () => {
  const shown = Number(read("scenarios.js").match(/export const SEED = (\d+);/)[1]), [first] = benchmark.seeds;
  const away = Array.from({ length: benchmark.runs }, (_, i) => benchmark.scenarios.reduce((sum, { methods, onTimeByRun }) =>
    sum + ["nearest", "engine"].reduce((n, m) => n + (onTimeByRun[m][i] - methods[m].onTime.mean) ** 2, 0), 0));
  assert.equal(shown, first + away.indexOf(Math.min(...away)));
});

test("the page brings no numbers of an older kind along", () => {
  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8").replace(/<script type="application\/json".*?<\/script>/gs, "");
  for (const old of ["Waterline", "practice evening", "On normal days", "tuning seeds"]) assert.ok(!page.includes(old), `the page still says "${old}"`);
});
