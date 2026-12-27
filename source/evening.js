/*
 * evening.js: one simulated evening, played by the engine from start to end and kept, so the page can
 * show any moment of it. Both ways of working get exactly the same orders. It is one of the 40 benchmark
 * evenings, played exactly as tests/scenario.mjs plays it: the surge and the rain both start at 18:35.
 */
import { applyEvent, clockText, countWaiting, createWorld, SETTINGS, stepWorld } from "./engine.js";
import { DATA } from "./page.js";

export const SEED = 1002;                          // the most typical of the 40 evenings: closest to their average
export const MINUTES = 60;
export const SURGE = { from: 5, to: 32 };          // in minutes from 18:30
export const STEPS = Math.round(MINUTES / SETTINGS.stepMin);
export const timeAt = (minute) => clockText(minute);

const kept = new Map();

/**
 * total[side][step] is how many orders wait, and areas[side][step * hexagons + hexagon] is where.
 * Side 0 is without, side 1 is with our engine. minutes holds the totals once a minute.
 */
export function playEvening({ surge, rain }) {
  const key = `${surge}/${rain}`;
  if (kept.has(key)) return kept.get(key);
  const world = createWorld(DATA.web, { seed: SEED, methods: ["nearest", "engine"] }), size = DATA.web.hexagons.length;
  const total = [0, 1].map(() => new Uint16Array(STEPS + 1)), areas = [0, 1].map(() => new Uint8Array((STEPS + 1) * size));
  const store = DATA.web.stores.findIndex((s) => s.name === DATA.benchmark.surgeStore), surgeStep = Math.round(SURGE.from / SETTINGS.stepMin);
  for (let step = 0; step <= STEPS; step++) {
    if (step) stepWorld(world);
    if (step === surgeStep) {
      applyEvent(world, { type: "surge", store, size: surge });
      if (rain) applyEvent(world, { type: "rain", on: true });
    }
    world.sides.forEach((side, i) => {
      total[i][step] = countWaiting(side);
      for (const id of side.open) if (side.orders[id].leftAt === null) areas[i][step * size + side.orders[id].hex]++;
    });
  }
  const each = STEPS / MINUTES, minutes = total.map((list) => Array.from({ length: MINUTES + 1 }, (_, m) => list[m * each]));
  const evening = { total, areas, minutes, size };
  kept.set(key, evening);
  return evening;
}
