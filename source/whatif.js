/*
 * whatif.js: tries other rules on copies of this moment. The running evening is only read, never changed.
 *
 * copyForPlan in the engine makes the copy. It does not know the real future: it draws new orders and
 * assumes that a surge the engine has noticed goes on for its usual time. Every rule gets the same orders.
 */
import { applyEvent, copyForPlan, scorePlan, stepWorld } from "./engine.js";

export const STRATEGIES = [
  { key: "alone", name: "Each store alone", text: "nothing is shared" },
  { key: "batching", name: "Share and group orders", text: "riders stay at their store" },
  { key: "borrow", name: "Also share riders", text: "no early refusals" },
  { key: "full", name: "Full APP_NAME", text: "also refuses early" },
];
export const FUTURES = 3;
export const MINUTES_AHEAD = 20;
const LONGEST = 60;                       // every order is delivered or lost long before this

/**
 * Plays every rule in every future. A generator, so the page can stay responsive: it yields the share
 * that is done and returns the results. change: one more event for the copies, such as rain, or null.
 */
export function* compareStrategies(world, { change = null, futures = FUTURES, minutes = MINUTES_AHEAD } = {}) {
  const from = world.now, until = from + minutes, seeds = Array.from({ length: futures }, (_, i) => 5000 + world.tick * 10 + i);
  const total = STRATEGIES.length * futures, results = [];
  // All copies are made first, so they show one moment even if the evening goes on.
  const copies = STRATEGIES.map(({ key }) => seeds.map((seed) => copyForPlan(world, key, seed)));
  let done = 0;
  for (const [i, { key }] of STRATEGIES.entries()) {
    const scores = [];
    for (const copy of copies[i]) {
      if (change) applyEvent(copy, change);
      const side = copy.sides[0], unfinished = () => side.open.some((id) => side.orders[id].placedAt < until);
      for (let n = 0; copy.now < until || (unfinished() && copy.now < from + LONGEST); n++) {
        stepWorld(copy);
        if (n % 4 === 0) yield (done + Math.min(0.95, (copy.now - from) / 45)) / total;
      }
      scores.push(scorePlan(copy, from, until));
      done++;
    }
    const share = (f) => scores.map((s) => (s.placed ? (100 * f(s)) / s.placed : 0)), mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    const onTime = share((s) => s.onTime), lost = share((s) => s.lostTotal);
    results.push({ key, orders: mean(scores.map((s) => s.placed)), onTime: mean(onTime), low: Math.min(...onTime), high: Math.max(...onTime), lost: mean(lost), averageMin: mean(scores.map((s) => s.averageMin ?? 0)) });
  }
  return { from, minutes, futures, results };
}
