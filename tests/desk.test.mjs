/* The situations, the explanations, the list of decisions, the what-if and the spreadsheet: all must say what the engine did. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { averagesCsv, compareRuns, METHOD_NAMES, runsCsv } from "../source/csv.js";
import { createFeed, readFeed } from "../source/decisions.js";
import { applyEvent, scoreSide, stepWorld } from "../source/engine.js";
import { canExplain, explainOrder } from "../source/explain.js";
import { findScenario, playScript, SCENARIOS, scriptOf, SEED, startScenario } from "../source/scenarios.js";
import { compareStrategies, STRATEGIES } from "../source/whatif.js";
import { CHEMBUR, data } from "./scenario.mjs";

const benchmark = JSON.parse(readFileSync(new URL("../source/benchmark.json", import.meta.url), "utf8"));
const OURS = 1, SCORED = 60;

/** Plays a situation like the page does, until every order of the first hour is delivered or lost. */
function play(key, { until = null } = {}) {
  const script = scriptOf(findScenario(key), CHEMBUR), feed = createFeed();
  const world = startScenario(data, { seen: (w) => readFeed(feed, w, w.sides[OURS]) });
  const open = () => world.sides.some((side) => side.open.some((id) => side.orders[id].placedAt < SCORED));
  while (until === null ? world.now < SCORED || open() : world.now < until) {
    if (playScript(world, script)) readFeed(feed, world, world.sides[OURS]);
    stepWorld(world);
    readFeed(feed, world, world.sides[OURS]);
  }
  return { world, feed };
}
const runs = Object.fromEntries(SCENARIOS.map(({ key }) => [key, play(key)]));
const facts = ({ world }) => JSON.stringify(world.sides.map((side) => side.orders.map((o) => [o.id, o.state, o.store, o.leftAt, o.endedAt, o.rider])));

test("every situation starts and ends the same, however often it is pressed", () => {
  for (const { key } of SCENARIOS) assert.equal(facts(play(key)), facts(runs[key]), key);
  assert.equal(new Set(Object.values(runs).map(facts)).size, SCENARIOS.length, "each situation is a different evening");
});

test("the surge situations on the live map end with the score of the same benchmark evening", () => {
  for (const [key, surge, rain] of [["20x", 20, false], ["25x", 25, false], ["20x-rain", 20, true]]) {
    const saved = benchmark.scenarios.find((s) => s.surge === surge && s.rain === rain).onTimeByRun, { world } = runs[key];
    ["nearest", "engine"].forEach((method, i) => {
      const { onTime, placed } = scoreSide(world, world.sides[i], { to: SCORED });
      assert.equal(Number(((100 * onTime) / placed).toFixed(1)), saved[method][SEED - benchmark.seeds[0]], `${key} ${method}`);
    });
  }
});

test("every decision about a store can be explained, and the parts add up to the estimate", () => {
  let seen = 0;
  for (const { world } of Object.values(runs)) for (const order of world.sides[OURS].orders) {
    if (!canExplain(order)) continue;
    const x = explainOrder(world, order);
    seen++;
    assert.ok(x.reason && x.outcome.text && x.options.every((o) => o.verdict), `order ${order.id}`);
    assert.doesNotMatch(JSON.stringify(x), /undefined|NaN|Infinity/);
    if (x.parts) {
      assert.ok(Math.abs(x.parts.reduce((sum, p) => sum + p.min, 0) - x.minutes) < 1e-6);
      assert.ok(x.parts.every((p) => p.min > -1e-6), JSON.stringify(x.parts));
      assert.equal(x.options.filter((o) => o.chosen).length, 1);
      const took = x.options.find((o) => o.chosen);
      assert.equal(took.inStock, took.asked, "the chosen store has every item");
    } else assert.equal(order.state, "lost");
    // The words must agree with the numbers beside them.
    for (const o of x.options.filter((option) => !option.chosen && x.parts)) {
      const slower = /([\d.]+) minutes slower/.exec(o.verdict), faster = /([\d.]+) minutes faster/.exec(o.verdict);
      if (slower) assert.ok(Math.abs(o.minutes - x.minutes - slower[1]) < 0.051);
      if (faster) assert.ok(Math.abs(x.minutes - o.minutes - faster[1]) < 0.051);
    }
  }
  assert.ok(seen > 700);
});

test("the list of decisions matches the engine's own counts", () => {
  for (const [key, { world, feed }] of Object.entries(runs)) {
    const side = world.sides[OURS], count = (kind, title) => feed.entries.filter((e) => e.kind === kind && (!title || e.title === title)).length;
    assert.equal(count("refused"), side.orders.filter((o) => o.lostTo === "turnedAway").length, key);
    assert.equal(count("event", "Order cancelled"), side.orders.filter((o) => o.lostTo === "cancelled").length, key);
    assert.equal(count("surge", "Surge detected"), side.log.filter((l) => l.kind === "surge").length, key);
    assert.equal(count("rider"), side.log.filter((l) => l.kind === "move").reduce((n, l) => n + l.riders, 0), key);
    const moved = side.orders.filter((o) => o.why?.options && o.why.chosen !== null && o.why.chosen !== o.why.options[0].store).length;
    assert.ok(count("redirect") >= moved, key);
    assert.ok(feed.entries.every((e, i) => e.title && e.where && e.text && !/undefined|NaN/.test(e.where + e.text) && (!i || e.at >= feed.entries[i - 1].at)));
  }
  assert.equal(runs.normal.feed.totals.surge, 0);
  for (const kind of ["surge", "redirect", "rider", "group"]) assert.ok(runs["20x"].feed.totals[kind] > 0, kind);
  assert.ok(runs["20x-rain"].feed.totals.refused > 0);
  assert.ok(runs.closed.feed.totals.store >= 2);
});

test("an order lost to missing stock or closed stores is in the list, with a reason", () => {
  for (const lose of ["closed", "stock"]) {
    const feed = createFeed(), world = startScenario(data, { seen: (w) => readFeed(feed, w, w.sides[OURS]) }), side = world.sides[OURS];
    if (lose === "closed") data.stores.forEach((_, store) => applyEvent(world, { type: "closed", store, closed: true }));
    while (world.now < 20) {
      if (lose === "stock") for (const store of side.stores) store.stock.fill(0);
      stepWorld(world);
      readFeed(feed, world, side);
    }
    const lost = side.orders.filter((o) => o.lostTo === lose), listed = feed.entries.filter((e) => e.title === "Order lost");
    assert.ok(lost.length > 5, lose);
    for (const order of lost) {
      assert.equal(listed.filter((e) => e.order === order.id).length, 1, `${lose}: order ${order.id}`);
      if (canExplain(order)) assert.match(explainOrder(world, order).outcome.text, /^Lost: /);
    }
  }
});

test("in every situation, an evening with what-ifs goes on exactly like one without", () => {
  const whole = (world) => JSON.stringify({ ...world, data: null }), shared = JSON.stringify(data);
  for (const { key } of SCENARIOS) {
    const { world } = play(key, { until: 16 }), { world: twin } = play(key, { until: 16 }), before = whole(world);
    assert.equal(before, whole(twin), key);
    for (const change of [null, { type: "rain", on: !world.rain }, { type: "closed", store: CHEMBUR, closed: !world.closed[CHEMBUR] }]) {
      for (const step of compareStrategies(world, { change, futures: 1 })) assert.ok(step <= 1);
      assert.equal(whole(world), before, `${key} after ${change?.type ?? "no change"}`);
    }
    for (let n = 0; n < 300; n++) { stepWorld(world); stepWorld(twin); }
    assert.equal(whole(world), whole(twin), `${key} half an hour later`);
  }
  assert.equal(JSON.stringify(data), shared, "the city and its stores are shared with the copies, and nobody writes to them");
});

test("the what-if leaves the running evening alone, repeats itself, and gives every rule the same orders", () => {
  const { world } = play("20x", { until: 16 }), before = JSON.stringify([world.sides, world.demand, world.rain, world.closed, world.surges, world.now]);
  const run = (options) => { const steps = compareStrategies(world, options); for (;;) { const { done, value } = steps.next(); if (done) return value; assert.ok(value >= 0 && value <= 1); } };
  const calm = run({ futures: 2 }), rain = run({ futures: 1, change: { type: "rain", on: true } });
  assert.equal(JSON.stringify([world.sides, world.demand, world.rain, world.closed, world.surges, world.now]), before);
  assert.deepEqual(run({ futures: 2 }), calm);
  assert.deepEqual(calm.results.map((r) => r.key), STRATEGIES.map((s) => s.key));
  assert.equal(new Set(calm.results.map((r) => r.orders)).size, 1);
  assert.ok(rain.results.every((r, i) => r.onTime <= calm.results[i].high));
});

test("the spreadsheet holds the saved benchmark, value for value", () => {
  const read = (csv) => { const [head, ...rows] = csv.trim().split("\r\n").map((line) => line.split(",")); return rows.map((row) => Object.fromEntries(row.map((v, i) => [head[i], v]))); };
  const averages = read(averagesCsv(benchmark)), all = read(runsCsv(benchmark));
  assert.equal(averages.length, 24);
  assert.equal(all.length, 240);
  for (const row of averages) {
    const s = benchmark.scenarios.find((x) => x.surge === +row.surge_times_normal && x.rain === (row.weather === "heavy rain")), key = Object.keys(METHOD_NAMES).find((m) => METHOD_NAMES[m] === row.method);
    assert.equal(+row.on_time_pct_mean, s.methods[key].onTime.mean);
    assert.equal(+row.lost_refused_early_pct_mean, s.methods[key].lostTurnedAway.mean);
    assert.equal(+row.longest_queue_orders_p90, s.methods[key].peakWaiting.high);
  }
  assert.ok(Object.values(averages[0]).every((v) => v !== "" && v !== "undefined"));
});

test("ahead of nearest rider in 235 of 240 runs, and of earliest arrival in all 240", () => {
  const ahead = (rival) => compareRuns(benchmark, rival).flat().filter((v) => v > 0).length;
  assert.equal(ahead("nearest"), 235);
  assert.equal(ahead("eta"), 240);
  assert.equal(benchmark.scenarios.reduce((n, s) => n + s.engineAhead, 0), 235);
  assert.equal(benchmark.scenarios.reduce((n, s) => n + s.engineAheadOfEta, 0), 240);
  const not = compareRuns(benchmark, "nearest").flatMap((list, i) => list.filter((v) => v <= 0).map((v) => [benchmark.scenarios[i].rain, v]));
  assert.ok(not.every(([rain]) => rain), "all exceptions are in heavy rain");
  assert.equal(not.filter(([, v]) => v < 0).length, 3);
});
