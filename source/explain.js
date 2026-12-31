/*
 * explain.js: puts the engine's own record of a decision into words. Every number here was written down
 * by chooseStore in engine.js at the moment it decided. The rules quoted are the ones in SETTINGS.
 */
import { clockText, SETTINGS } from "./engine.js";

const E = SETTINGS.engine;
const inTime = (o) => o.eta <= SETTINGS.targetMin - E.targetBufferMin + 1e-9;
const one = (v) => v.toFixed(1);
/** A value above a limit, never rounded down to the limit itself. */
export const over = (v, limit) => (+one(v) > limit ? one(v) : `just over ${limit}`);
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const storeName = (world, s) => world.data.stores[s].name;
const goods = (world, product) => world.data.products[product].name;

/** In a few words, why the engine took this store. */
function whyChosen(world, { options, factor, nearest, chosen }, took) {
  const first = options[0], usual = storeName(world, first.store);
  if (factor === "faster") return `${one(first.eta - took.eta)} minutes faster than ${usual}, the nearest store.`;
  if (factor === "spare") return `It can deliver on time, and ${usual} has a surge. This leaves the packers there for others.`;
  if (factor === "leastHarm") return "No store can make 15 minutes. This one holds up other customers the least.";
  const instead = { closed: `${usual} is closed.`, stock: `${usual} is out of ${goods(world, first.missing ?? 0)}.`, spoils: `Cold food would spoil on the way from ${usual}.` }[factor];
  if (instead) return `${instead} ${nearest === chosen ? "It still does its best." : "This is the nearest store that can do it."}`;
  if (inTime(took)) return "It is the nearest store and can deliver on time.";
  return options.some((o) => !o.out && inTime(o)) ? "It is the nearest store. Another one is only a little faster." : "No store can make 15 minutes. The nearest one holds up other customers the least.";
}

/** Why the engine did not take this store. Follows the order of the checks in chooseStore. */
function whyNot(world, order, { options, factor }, o, took) {
  if (o.out === "closed") return "Closed.";
  if (o.out === "stock") { const i = order.items.findIndex(([product]) => product === o.missing); return `Out of stock: ${goods(world, o.missing)}, ${o.stock[i]} left, ${order.items[i][1]} needed.`; }
  if (o.out === "spoils") return `Cold food would spoil: ${over(o.packedMin, SETTINGS.spoilMin[order.cold])} minutes from packing to the door, ${SETTINGS.spoilMin[order.cold]} is the limit.`;
  if (!took) return `Would take ${Math.round(o.eta)} minutes.`;
  const usable = options.filter((x) => !x.out), slower = o.eta - took.eta;
  if (usable.some(inTime)) {
    if (factor === "faster") return slower > 0.05 ? `${one(slower)} minutes slower.` : "Just as fast, but farther away.";
    if (factor === "spare" && o.km < took.km) return o.surge ? "Has a surge. Its packers are kept for other orders." : `Nearer, but late: ${one(o.eta)} minutes.`;
    if (slower >= 0) return `Farther away and ${slower > 0.05 ? `${one(slower)} minutes slower` : "not faster"}.`;
    return inTime(took) ? `${one(-slower)} minutes faster, but the ${factor === "spare" ? "chosen" : "nearest"} store is on time too.` : `Only ${one(-slower)} minutes faster. Changing store needs more than ${E.clearlyFasterMin}.`;
  }
  if (o.surge && !took.surge) return "Has a surge. Its packers are kept for orders that can still be on time.";
  if (o.eta > E.turnAwayMin) return `Over the limit of ${E.turnAwayMin} minutes.`;
  // The engine adds a cost for riders who are away for long, and for stores with a long packing list.
  const away = E.lateRideWeight * (o.ride - took.ride), list = E.lateQueueWeight * (o.pickAt - took.pickAt), more = away >= list ? "keeps a rider away for longer" : "adds to a longer packing list";
  if (slower >= 0.05) return `${one(slower)} minutes slower${Math.max(away, list) > 0.3 ? `, and it ${more}` : ""}.`;
  return `${slower > -0.05 ? "Just as fast" : `${one(-slower)} minutes faster`}, but it ${more}. That would delay other customers.`;
}

/** What became of the order. */
function outcome(world, order) {
  const took = order.endedAt === null ? 0 : Math.round(order.endedAt - order.placedAt);
  if (order.state === "delivered") return { text: `Delivered after ${count(took, "minute")}${order.spoiled ? ". The cold food spoiled" : ""}.`, good: took <= SETTINGS.targetMin && !order.spoiled };
  if (order.state === "lost") return { text: { cancelled: `The customer gave up after ${count(took, "minute")}.`, turnedAway: "Refused at once, so the customer does not wait for nothing.", stock: "Lost: no open store nearby has every item.", closed: "Lost: no store nearby is open." }[order.lostTo], good: false };
  return { text: { queued: "Waiting to be packed.", picking: "Being packed now.", ready: "Packed, waiting for a rider.", out: "On the road." }[order.state], good: null };
}

/** Whether the engine's record of an order can be explained. Orders without shared stores have no choice to explain. */
export const canExplain = (order) => !!order?.why?.options?.length;

/** Everything the page shows about one order. */
export function explainOrder(world, order) {
  const { why } = order, { options, chosen, at } = why, took = options.find((o) => o.store === chosen) ?? null;
  const waited = at - order.placedAt;                     // more than 0 only if the order had to move to another store
  const parts = took && [
    ...(waited > 0.05 ? [{ key: "waited", label: "Waited before it moved here", min: waited }] : []),
    { key: "pack", label: "Queue and packing", min: took.pickAt - waited },
    { key: "wait", label: "Wait for a rider", min: Math.max(0, took.riderWait) },
    { key: "ride", label: "Ride by street", min: took.ride },
    { key: "door", label: "Handover and other stops", min: took.eta - took.pickAt - Math.max(0, took.riderWait) - took.ride },
  ];
  return {
    id: order.id, area: world.data.areaNames?.[order.hex] ?? null, near: storeName(world, order.zone), placedAt: clockText(order.placedAt), decidedAt: clockText(at),
    items: order.items.map(([product, qty]) => ({ name: goods(world, product), qty })), cold: order.cold,
    store: took && storeName(world, chosen), minutes: took?.eta ?? why.best ?? null, promise: took ? order.promise : null, parts,
    reason: took ? whyChosen(world, why, took)
      : why.factor === "turnedAway" ? `The best estimate is ${over(why.best, E.turnAwayMin)} minutes, from ${storeName(world, why.bestStore)}. Above ${E.turnAwayMin} minutes the engine says no at once.`
      : why.factor === "stock" ? "No open store within 5 km has every item." : "No store within 5 km is open.",
    options: options.map((o) => ({
      store: storeName(world, o.store), km: o.km, chosen: o === took, minutes: o.eta ?? null, free: o.free, riders: o.riders, waiting: o.waiting,
      inStock: order.items.filter(([, qty], i) => o.stock[i] >= qty).length, asked: order.items.length, lowest: Math.min(...o.stock),
      verdict: o === took ? "Chosen." : whyNot(world, order, why, o, took),
    })),
    outcome: outcome(world, order),
  };
}
