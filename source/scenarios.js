/*
 * scenarios.js: the ready-made situations on the live map. Each one starts the same saved evening again
 * at 18:35 and tells the engine what happens, and when. Everything after that is worked out live.
 *
 * The surge and the rain start at 18:35, exactly as in tests/benchmark.mjs. So the 20x, 25x and rain
 * situations are benchmark evenings, and the live map ends with the same score as the benchmark.
 */
import { applyEvent, createWorld, stepWorld } from "./engine.js";

export const SEED = 1039;                 // the most typical of the 40 benchmark evenings: closest to their average
export const START_TICK = 50;             // 18:35
const CLOSE_TICK = 150;                   // 18:45

export const SCENARIOS = [
  { key: "normal", name: "Normal evening", text: "No surge and no rain." },
  { key: "20x", name: "20× surge", text: "20 times the orders near Chembur, from 18:35.", surge: 20 },
  { key: "25x", name: "25× surge", text: "25 times the orders near Chembur, from 18:35.", surge: 25 },
  { key: "20x-rain", name: "Surge in heavy rain", text: "20 times the orders near Chembur and heavy rain, from 18:35.", surge: 20, rain: true },
  { key: "closed", name: "Store closes", text: "20 times the orders near Chembur. At 18:45 the Chembur store closes.", surge: 20, closes: true },
];

/** The buttons, plus the other benchmark situations, which the dashboard can open: 15x, 15x-rain and 25x-rain. */
export function findScenario(key) {
  const button = SCENARIOS.find((s) => s.key === key), other = /^(15|20|25)x(-rain)?$/.exec(key ?? "");
  if (button || !other) return button ?? null;
  const surge = +other[1], rain = !!other[2];
  return { key, name: `${surge}× surge${rain ? " in heavy rain" : ""}`, text: `${surge} times the orders near Chembur${rain ? " and heavy rain" : ""}, from 18:35.`, surge, rain };
}

/** What will happen, as a list of [tick, event]. */
export function scriptOf({ surge = 0, rain = false, closes = false }, store) {
  return [
    ...(surge ? [[START_TICK, { type: "surge", store, size: surge }]] : []),
    ...(rain ? [[START_TICK, { type: "rain", on: true }]] : []),
    ...(closes ? [[CLOSE_TICK, { type: "closed", store, closed: true }]] : []),
  ];
}

/** Hands the engine everything that is due now. Call it before each step. Gives back whether something happened. */
export function playScript(world, script) {
  const due = script.filter(([tick]) => tick === world.tick);
  for (const [, event] of due) applyEvent(world, event);
  return due.length > 0;
}

/** A new evening at 18:35. The same situation always starts from exactly the same state. */
export function startScenario(data, { plan = "full", methods = ["nearest", "engine"], seen = () => {} } = {}) {
  const world = createWorld(data, { seed: SEED, methods, plan });
  while (world.tick < START_TICK) { stepWorld(world); seen(world); }
  return world;
}
