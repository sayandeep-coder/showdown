/*
 * Runs many scenarios at once on several processor cores. Each job is one runScenario call, and
 * results come back in the order the jobs were given, so the output never depends on timing.
 */
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker } from "node:worker_threads";

if (!isMainThread) {
  const { runScenario } = await import("./scenario.mjs");
  const { SETTINGS } = await import("../source/engine.js");
  const defaults = { ...SETTINGS.engine }, { roadFactor } = SETTINGS;
  parentPort.on("message", ({ index, job }) => {
    Object.assign(SETTINGS.engine, defaults, job.settings ?? {});
    SETTINGS.roadFactor = job.roadFactor ?? roadFactor;
    const { all, zone, peak, help } = runScenario(job);
    parentPort.postMessage({ index, result: { all, zone, peak, help } });
  });
}

export function createPool(size = Math.max(1, Math.min(8, availableParallelism() - 3))) {
  const workers = Array.from({ length: size }, () => new Worker(new URL(import.meta.url)));
  return {
    run(jobs) {
      return new Promise((resolve, reject) => {
        const results = new Array(jobs.length);
        let next = 0, done = 0;
        for (const worker of workers) {
          worker.removeAllListeners();
          worker.on("error", reject);
          worker.on("message", ({ index, result }) => {
            results[index] = result;
            if (++done === jobs.length) resolve(results);
            else if (next < jobs.length) worker.postMessage({ index: next, job: jobs[next++] });
          });
          if (next < jobs.length) worker.postMessage({ index: next, job: jobs[next++] });
        }
      });
    },
    close: () => Promise.all(workers.map((w) => w.terminate())),
  };
}
