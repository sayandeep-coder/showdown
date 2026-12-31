/*
 * desk.js: the side panel of the live map. Besides the numbers it has three more views:
 *   Decisions   what the engine decided, newest first
 *   Why         one order: which stores the engine compared, and why it took this one
 *   What if     other rules, tried on copies of this moment
 * It shows what the engine recorded. It never changes the evening.
 */
import { KINDS } from "./decisions.js";
import { clockText } from "./engine.js";
import { canExplain, explainOrder } from "./explain.js";
import { $, el, setText } from "./page.js";
import { compareStrategies, FUTURES, MINUTES_AHEAD, STRATEGIES } from "./whatif.js";

const TABS = ["numbers", "decisions", "why", "whatif"], MOST = 400, HOLD_MS = 5000;
const canHover = matchMedia("(hover: hover)");
let live = null;                          // given by live.js: world(), feed(), ours, store(), fullEngine(), wait(), goOn()
let open = "numbers", kind = "all", listed = 0;
let shown = null, following = true, since = -HOLD_MS, painted = "";           // the order on the Why view
let job = 0;                              // number of the what-if that is running, so an old one can stop

const side = () => live.world().sides[live.ours];
const one = (v) => v.toFixed(1);

// ===================================================================== tabs

export const openTab = () => open;
export function showTab(tab, focus = false) {
  open = tab;
  for (const name of TABS) {
    const button = $(`tab-${name}`), here = name === tab;
    button.setAttribute("aria-selected", here);
    button.tabIndex = here ? 0 : -1;
    $(`desk-${name}`).hidden = !here;
    if (here && focus) button.focus();
  }
  if (document.querySelector(".live").scrollHeight <= innerHeight) document.querySelector(".panel").scrollTop = 0;
  refreshDesk(true);
}

// ===================================================================== decisions

function decisionRow(entry) {
  const line = [el("time", { textContent: clockText(entry.at) }), el("b", { textContent: entry.title }), el("span", { className: "where", textContent: entry.where }), el("span", { className: "what", textContent: entry.text })];
  const explained = entry.order !== undefined && canExplain(side().orders[entry.order]);
  const row = el(explained ? "button" : "div", { className: `decision ${entry.kind}` }, ...line);
  if (explained) { row.type = "button"; row.append(el("span", { className: "more-link", textContent: "Why?" })); row.addEventListener("click", () => { showOrder(entry.order); showTab("why", true); }); }
  return el("li", {}, row);
}

/** New entries are added on top. The rows below stay the same nodes, so a click never lands on a row that was just replaced. */
function refreshDecisions(again) {
  const { entries, totals } = live.feed(), list = $("decision-list");
  setText($("count-all"), entries.length);
  for (const name of Object.keys(KINDS)) setText($(`count-${name}`), totals[name]);
  if (again) { list.replaceChildren(); listed = 0; }
  const wanted = (e) => kind === "all" || e.kind === kind;
  if (!again && canHover.matches && list.matches(":hover")) {          // the list waits while somebody points at it
    const waiting = entries.slice(listed).filter(wanted).length;
    setText($("decision-note"), waiting ? `${waiting} new. The list goes on when you move the pointer away.` : "Newest first.");
    return;
  }
  setText($("decision-note"), "Newest first.");
  const rows = entries.slice(listed).filter(wanted).slice(-MOST).map(decisionRow).reverse();
  listed = entries.length;
  if (rows.length) list.prepend(...rows);
  while (list.children.length > MOST) list.lastChild.remove();
  $("no-decisions").hidden = list.children.length > 0;
}

// ===================================================================== why this store

const explained = () => side().orders.filter(canExplain);

function showOrder(id, follow = false) {
  shown = id;
  following = follow;
  since = performance.now();
  painted = "";
}

function step(by) {
  const list = explained(), at = list.findIndex((o) => o.id === shown), next = list[Math.min(list.length - 1, Math.max(0, at + by))];
  if (next) showOrder(next.id);
  refreshWhy();
}

const PART_CLASS = { waited: "waited", pack: "pack", wait: "wait", ride: "ride", door: "door" };

function refreshWhy() {
  const list = explained();
  if (following && performance.now() - since > HOLD_MS && list.length && !$("desk-why").contains(document.activeElement?.closest("#why-body"))) {
    const newest = list.at(-1).id;
    if (newest !== shown) { shown = newest; since = performance.now(); }
  }
  const order = shown === null ? null : side().orders[shown], ready = !!order && canExplain(order);
  $("why-body").hidden = !ready;
  $("why-none").hidden = ready;
  $("why-follow").setAttribute("aria-pressed", following);
  $("why-back").disabled = !ready || order === list[0];
  $("why-next").disabled = !ready || order === list.at(-1);
  if (!ready) return setText($("why-none"), live.sharing() ? "No order has been placed yet." : "With \u201cShare the orders\u201d off, every order simply goes to the nearest store.");
  const key = `${shown}/${order.why.at}/${order.state}/${order.endedAt}`;
  if (key === painted) return;
  painted = key;
  const x = explainOrder(live.world(), order);
  setText($("why-title"), `Order ${x.id + 1}`);
  const goods = x.items.map(({ name, qty }) => (qty > 1 ? `${name} ×${qty}` : name)).join(", ");
  const body = [
    el("p", { className: "small", textContent: `${x.area ? `${x.area}, near ${x.near}` : `Near ${x.near}`}. Placed at ${x.placedAt}. ${goods}.` }),
    el("h3", { textContent: x.store ? `Goes to ${x.store}` : "Not accepted" }),
    el("p", { className: "reason", textContent: x.reason }),
  ];
  if (x.parts) {
    const total = x.parts.reduce((sum, p) => sum + p.min, 0);
    body.push(
      el("div", { className: "parts", ariaHidden: "true" }, ...x.parts.filter((p) => p.min > 0.05).map((p) => el("i", { className: PART_CLASS[p.key], style: `flex-grow:${p.min / total}` }))),
      el("dl", { className: "part-list" }, ...x.parts.map((p) => el("div", {}, el("dt", {}, el("i", { className: PART_CLASS[p.key] }), p.label), el("dd", { textContent: one(Math.max(0, p.min)) }))),
        el("div", { className: "sum-line" }, el("dt", { textContent: "Estimate, minutes" }), el("dd", { textContent: one(x.minutes) }))),
      el("p", { className: "small", textContent: `The customer is told: at most ${Math.round(x.promise)} minutes.` }));
  }
  const cell = (text, small) => el("td", {}, text, ...(small ? [el("small", { textContent: small })] : []));
  body.push(el("h3", { textContent: `Stores it compared at ${x.decidedAt}` }), el("table", { className: "options" },
    el("thead", {}, el("tr", {}, ...["Store", "Minutes", "Riders", "Items"].map((text) => { const th = el("th", { textContent: text }); th.scope = "col"; return th; }))),
    ...x.options.map((o) => el("tbody", { className: o.chosen ? "chosen" : "" },
      el("tr", {}, Object.assign(el("th", { textContent: o.store }), { scope: "row" }), cell(o.minutes === null ? "–" : one(o.minutes)), cell(`${o.free} of ${o.riders}`, "free"), cell(`${o.inStock} of ${o.asked}`, `lowest ${o.lowest}`)),
      el("tr", {}, Object.assign(el("td", { textContent: `${o.verdict} ${one(o.km)} km away, ${o.waiting} waiting.` }), { colSpan: 4 }))))));
  body.push(el("p", { className: `outcome ${x.outcome.good === null ? "" : x.outcome.good ? "good" : "bad"}`, textContent: x.outcome.text }));
  $("why-body").replaceChildren(...body);
}

/** The order that is marked on the map, or null. */
export const orderOnMap = () => (open === "why" && shown !== null ? side().orders[shown] ?? null : null);

// ===================================================================== what if

const CHANGES = {
  none: () => null,
  rain: (world) => (world.rain ? { type: "rain", on: false } : { type: "rain", on: true }),
  closed: (world, store) => ({ type: "closed", store, closed: !world.closed[store] }),
};

function refreshWhatIf() {
  const world = live.world(), name = world.data.stores[live.store()].name;
  setText($("if-rain"), world.rain ? "The rain stops" : "Heavy rain starts");
  setText($("if-closed"), `${name} ${world.closed[live.store()] ? "opens again" : "closes"}`);
  setText($("if-now"), clockText(world.now));
}

/** Plays the copies in short pieces between two pictures, so the page never freezes. The evening waits meanwhile. */
function runWhatIf() {
  const world = live.world(), mine = ++job, button = $("if-run"), picked = document.querySelector('input[name="if"]:checked').value;
  const change = CHANGES[picked](world, live.store()), label = picked === "none" ? "" : $(`if-${picked}`).textContent;
  const steps = compareStrategies(world, { change }), full = live.fullEngine();
  live.wait();
  button.disabled = true;
  $("if-result").hidden = true;
  const piece = () => {
    if (mine !== job) return;
    const end = performance.now() + 26;
    let last;
    do last = steps.next(); while (!last.done && performance.now() < end);
    if (!last.done) { button.style.setProperty("--done", `${last.value * 100}%`); setText(button, `Trying the rules: ${Math.round(last.value * 100)}%`); return requestAnimationFrame(piece); }
    finishWhatIf();
    showWhatIf(last.value, label, full);
    live.goOn();
  };
  requestAnimationFrame(piece);
}

function finishWhatIf() {
  const button = $("if-run");
  button.disabled = false;
  button.style.removeProperty("--done");
  setText(button, "Compare 4 strategies");
}

function showWhatIf({ from, minutes, futures, results }, label, full) {
  const most = Math.max(...results.map((r) => r.onTime));
  setText($("if-when"), `Simulated estimate for the ${minutes} minutes from ${clockText(from)}${label ? `. ${label}` : ""}`);
  $("if-rows").replaceChildren(...results.map((r, i) => {
    const { key, name, text } = STRATEGIES[i], best = Math.round(r.onTime) === Math.round(most);
    return el("li", { className: best ? "best" : "" },
      el("p", {}, el("b", { textContent: name }), el("span", { textContent: key === "full" && full ? "running now" : text })),
      el("div", { className: "bar" }, el("i", { style: `width:${r.onTime}%` }), el("b", { textContent: `${Math.round(r.onTime)}%` })),
      el("p", { className: "small", textContent: `on time (${Math.round(r.low)} to ${Math.round(r.high)}%). ${Math.round(r.lost)}% lost, ${one(r.averageMin)} minutes on average` }));
  }));
  setText($("if-note"), `Estimate, not guaranteed. Each number is the average of ${futures} simulated futures, and the brackets show the lowest and the highest. It counts the open orders and the new ones of the next ${minutes} minutes, about ${Math.round(results[0].orders)}, until each is delivered or lost. Every strategy gets the same orders.`);
  $("if-result").hidden = false;
}

// ===================================================================== together

export function refreshDesk(again = false) {
  const { entries } = live.feed();
  setText($("decision-count"), entries.length);
  if (open === "decisions") refreshDecisions(again);
  if (open === "why") refreshWhy();
  if (open === "whatif") refreshWhatIf();
}

/** A new evening has started: forget everything about the old one. */
export function resetDesk() {
  job++;
  finishWhatIf();
  $("if-result").hidden = true;
  shown = null; following = true; since = -HOLD_MS; painted = "";
  $("decision-list").replaceChildren();
  listed = 0;
  refreshDesk(true);
}

export function buildDesk(given) {
  live = given;
  const filters = [["all", "All"], ...Object.entries(KINDS)];
  $("decision-kinds").append(...filters.map(([key, text]) => {
    const input = el("input", { type: "radio", name: "kind", value: key, checked: key === "all" });
    input.addEventListener("change", () => { kind = key; refreshDecisions(true); });
    return el("label", {}, input, el("span", {}, `${text} `, el("b", { id: `count-${key}`, textContent: "0" })));
  }));
  TABS.forEach((tab, i) => {
    $(`tab-${tab}`).addEventListener("click", () => showTab(tab));
    $(`tab-${tab}`).addEventListener("keydown", (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      showTab(TABS[(to + TABS.length) % TABS.length], true);
    });
  });
  $("why-back").addEventListener("click", () => step(-1));
  $("why-next").addEventListener("click", () => step(1));
  $("why-follow").addEventListener("click", () => { following = !following; since = -HOLD_MS; refreshWhy(); });
  $("if-run").addEventListener("click", runWhatIf);
  for (const [id, value] of [["if-minutes", MINUTES_AHEAD], ["if-futures", FUTURES]]) setText($(id), value);
}
