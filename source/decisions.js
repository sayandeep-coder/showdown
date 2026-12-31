/*
 * decisions.js: the list of what the engine decided, in the order in which it happened. It reads the
 * engine's log and the reason that the engine keeps with every order, trip and rider. It decides nothing.
 */
import { SETTINGS } from "./engine.js";
import { over } from "./explain.js";

/** The kinds of entry, in the order of the buttons above the list. */
export const KINDS = {
  surge: "Surge", redirect: "Redirected", rider: "Riders", group: "Grouped", refused: "Refused", store: "Store",
};
const round = (v) => Math.round(v);
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const createFeed = () => ({ entries: [], totals: Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, 0])), log: 0, orders: 0, open: new Set(), seen: new WeakSet() });

/** Adds everything that is new since the last call. Call it after every step and after every event. */
export function readFeed(feed, world, side) {
  const name = (s) => world.data.stores[s].name;
  const add = (kind, title, where, text, more = {}) => {
    feed.entries.push({ n: feed.entries.length, at: world.now, kind, title, where, text, ...more });
    if (kind in feed.totals) feed.totals[kind]++;
  };
  const isNew = (thing) => !!thing && !feed.seen.has(thing) && !!feed.seen.add(thing);

  for (; feed.log < side.log.length; feed.log++) {
    const { kind, text, store } = side.log[feed.log], number = (/\d+/.exec(text) ?? [0])[0], at = store === null ? "" : name(store);
    if (kind === "surge") add("surge", "Surge detected", at, `${text.replace(/^.*?: /, "")}.`, { store });
    else if (kind === "calm") add("surge", "Surge over", at, "The store keeps up again.", { store });
    else if (kind === "store" && text.endsWith(" closed")) add("store", "Store closed", at, "Its new orders go to other stores.", { store });
    else if (kind === "store" && text.endsWith(" reopened")) add("store", "Store open again", at, "It takes orders again.", { store });
    else if (kind === "store") add("store", "Orders moved", at, `${count(+number, "order")} not yet packed ${number === "1" ? "goes" : "go"} to other stores.`, { store });
    else if (kind === "rain") add("event", text.startsWith("Heavy") ? "Heavy rain starts" : "Rain eases", "all stores", text.startsWith("Heavy") ? `${text.replace("Heavy rain: rides", "Rides")}.` : "Riders are coming back.");
    else if (kind === "demand") add("event", "Demand rises", at, `People near it start to order up to ${number} times as much.`, { store });
  }

  // Orders: placed since the last call, or moved because their store closed.
  const look = (order) => {
    const { why } = order;
    if (!isNew(why) || !why.options) return;
    if (why.factor === "turnedAway") add("refused", "Order refused", `near ${name(order.zone)}`, `The best estimate is ${over(why.best, SETTINGS.engine.turnAwayMin)} minutes. The limit is ${SETTINGS.engine.turnAwayMin}.`, { order: order.id });
    else if (why.chosen === null) add("event", "Order lost", `near ${name(order.zone)}`, why.factor === "stock" ? "No open store nearby has every item." : "No store nearby is open.", { order: order.id });
    else if (why.chosen !== why.options[0].store) {
      const from = why.options[0], to = why.options.find((o) => o.store === why.chosen), usual = name(from.store), min = `${round(to.eta)} minutes`;
      const text = { faster: `${min} instead of ${round(from.eta)}.`, spare: `${min}, still on time. ${usual} has a surge.`, leastHarm: `${min}. Late from every store, and this one holds up others the least.` }[why.factor]
        ?? { closed: `${usual} is closed. ${min}.`, stock: `${usual} does not have every item. ${min}.`, spoils: `Cold food would spoil from ${usual}. ${min}.` }[from.out];
      add("redirect", "Order redirected", `${usual} to ${name(to.store)}`, text, { order: order.id });
    }
  };
  for (const id of feed.open) look(side.orders[id]);
  for (; feed.orders < side.orders.length; feed.orders++) look(side.orders[feed.orders]);
  for (const id of feed.open) if (side.orders[id].lostTo === "cancelled") add("event", "Order cancelled", `near ${name(side.orders[id].zone)}`, `It was still in the store after ${SETTINGS.cancelMin} minutes.`, { order: id });
  feed.open = new Set(side.open);

  for (const rider of side.riders) {
    const { trip, why } = rider;
    if (isNew(trip) && trip.orders.length > 1) {
      const { minutes, aloneMinutes } = trip.why;
      add("group", "Orders grouped", `from ${name(trip.from)}`, `${count(trip.orders.length, "order")} in one trip of ${round(minutes)} minutes${aloneMinutes ? `, instead of ${round(aloneMinutes)} one by one` : ""}.`, { order: trip.orders[0], store: trip.from });
    }
    if (isNew(why) && (why.type === "borrowed" || (why.type === "next" && why.to !== why.from && why.to !== rider.home))) {
      const { ride, saved } = why.type === "borrowed" ? why : why.options.find((o) => o.store === why.to);
      add("rider", "Rider transferred", `${name(why.from)} to ${name(why.to)}`, `${round(ride)} minutes away. Worth about ${saved.toFixed(1)} more orders on time.`, { store: why.to });
    }
  }
}
