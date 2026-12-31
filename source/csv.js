/*
 * csv.js: the saved benchmark as two tables for a spreadsheet. Nothing is worked out again here:
 * every value comes from source/benchmark.json, which tests/benchmark.mjs wrote.
 */
export const METHOD_NAMES = { nearest: "Nearest rider", simple: "Simple grouping", eta: "Earliest arrival", engine: "APP_NAME" };

const COLUMNS = {
  onTime: "on_time_pct", onTimeSurgeArea: "on_time_busy_area_pct", onTimeOtherAreas: "on_time_other_areas_pct", averageMin: "average_minutes", slowest10Min: "slowest_10pct_minutes",
  lost: "lost_pct", lostCancelled: "lost_cancelled_pct", lostStock: "lost_out_of_stock_pct", lostTurnedAway: "lost_refused_early_pct", spoiled: "spoiled_cold_food_pct",
  idleRiders: "rider_idle_pct", perTrip: "orders_per_trip", keptPromise: "kept_promise_pct", peakWaiting: "longest_queue_orders",
};
const weather = (s) => (s.rain ? "heavy rain" : "dry");
const text = (rows) => rows.map((row) => row.map((v) => (/[",\n]/.test(v) ? `"${String(v).replaceAll('"', '""')}"` : v)).join(",")).join("\r\n") + "\r\n";

/** One row for each situation and method: the average, and the range that holds the middle 80% of evenings. */
export function averagesCsv({ scenarios, runs }) {
  const measures = Object.entries(COLUMNS);
  return text([
    ["surge_times_normal", "weather", "method", "simulated_evenings", ...measures.flatMap(([, name]) => [`${name}_mean`, `${name}_p10`, `${name}_p90`])],
    ...scenarios.flatMap((s) => Object.keys(METHOD_NAMES).map((m) => [s.surge, weather(s), METHOD_NAMES[m], runs, ...measures.flatMap(([key]) => { const { mean, low, high } = s.methods[m][key]; return [mean, low, high]; })])),
  ]);
}

/** One row for each of the 240 test runs: orders on time with every method. */
export function runsCsv({ scenarios, seeds }) {
  const methods = Object.keys(METHOD_NAMES);
  return text([
    ["evening_seed", "surge_times_normal", "weather", ...methods.map((m) => `on_time_pct_${METHOD_NAMES[m].toLowerCase().replaceAll(" ", "_")}`)],
    ...scenarios.flatMap((s) => s.onTimeByRun.engine.map((_, i) => [seeds[0] + i, s.surge, weather(s), ...methods.map((m) => s.onTimeByRun[m][i])])),
  ]);
}

/** How one test run ended against a rival: 1 more orders on time, 0 the same number, -1 fewer. In the order of the situations. */
export const compareRuns = ({ scenarios }, rival) => scenarios.map((s) => s.onTimeByRun.engine.map((v, i) => Math.sign(v - s.onTimeByRun[rival][i])));
