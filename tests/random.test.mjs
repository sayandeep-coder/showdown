/* Presses any control at any time and checks the rules after every step. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEvent, createWorld, replaySide, stepWorld } from "../source/engine.js";
import { ALL, checkRules, outcome } from "./rules.mjs";
import { data } from "./scenario.mjs";

for (const seed of [21, 22, 23]) {
  test(`any control, pressed at any time, keeps the rules (random presses, set ${seed})`, () => {
    let state = seed;
    const roll = (n) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return Math.floor((state / 0x7fffffff) * n) % n; };
    const world = createWorld(data, { seed, methods: ALL });
    for (let tick = 0; tick < 900; tick++) {
      if (roll(12) === 0) {
        const store = roll(8);
        const event = [
          { type: "surge", store, size: 1 + roll(25) }, { type: "rain", on: roll(2) === 1 },
          { type: "closed", store, closed: roll(2) === 1 }, { type: "plan", plan: ["batching", "borrow", "full"][roll(3)] },
          { type: "switches", group: roll(2) === 1, borrow: roll(2) === 1, shift: roll(2) === 1, auto: roll(4) === 0 },
          { type: "surgeStop", store },
        ][roll(6)];
        applyEvent(world, event);
        checkRules(world);
      }
      stepWorld(world);
      checkRules(world);
    }
    for (const [i, method] of ALL.entries()) assert.deepEqual(outcome(replaySide(world, method)), outcome(world.sides[i]), "a replay must match the live run");
  });
}
