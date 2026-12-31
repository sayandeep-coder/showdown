/*
 * dashboard.js: the saved numbers of a surge, with all four methods side by side. They come from the same
 * 40 benchmark evenings (source/benchmark.json and source/ideas.json). Nothing here follows the live map.
 * Only the chart over time is played right here: it is one of the 40 evenings.
 */
import { columns, evenings, honeycomb, moves, overTime, stacks } from "./charts.js";
import { averagesCsv, compareRuns, METHOD_NAMES, runsCsv } from "./csv.js";
import { SETTINGS } from "./engine.js";
import { playEvening, SURGE, timeAt } from "./evening.js";
import { $, COLOURS, DATA, el, setText, svg } from "./page.js";
import { startCity } from "./paper.js";

const WITHOUT = "Without APP_NAME", WITH = "With APP_NAME", METHODS = Object.keys(METHOD_NAMES);
const chosen = { surge: 20, rain: false };
const whole = (v) => Math.round(v), percent = (v) => `${Math.round(v)}%`, exact = (v) => `${v.toFixed(1)}%`;
const situation = (surge = chosen.surge, rain = chosen.rain) => DATA.benchmark.scenarios.find((s) => s.surge === surge && s.rain === rain);
const pair = (key, surge) => { const { nearest, engine } = situation(surge).methods; return [nearest[key].mean, engine[key].mean]; };
/** The difference between two averages, before they are rounded. Percentages differ in points, never in percent. */
const signed = (v, digits) => `${v > 0 ? "+" : v < 0 ? "\u2013" : ""}${Math.abs(v).toFixed(digits)}`;
const points = (from, to) => `${signed(to - from, 1)} points`;
const list = (names) => names.join(", ").replace(/, ([^,]+)$/, " and $1");

/** What the four methods are compared on. more: a larger number is better. */
const MEASURES = [
  { title: "Orders on time", what: "at the door within 15 minutes", of: (m) => m.onTime.mean, show: percent, more: true },
  { title: "Lost orders", what: "cancelled, out of stock or refused", of: (m) => m.lost.mean, show: percent },
  { title: "Longest queue", what: "most orders waiting at one time", of: (m) => m.peakWaiting.mean, show: whole, change: (a, b) => `${signed(b - a, 0)} orders` },
  { title: "Riders at work", what: "part of their time", of: (m) => 100 - m.idleRiders.mean, show: percent, more: true },
  { title: "Spoiled cold food", what: "of 100 orders", of: (m) => m.spoiled.mean, show: exact },
  { title: "Minutes to deliver", what: "lost orders are not counted", of: (m) => m.averageMin.mean, show: (v) => v.toFixed(1) },
];

/** The first thing under the banner: four numbers for the usual surge, and the 240 test runs. */
function showKeyResults() {
  const at = (rain) => situation(20, rain).methods;
  $("key-results").replaceChildren(...MEASURES.slice(0, 4).map(({ title, what, of, show, change = points }) => {
    const [[was, now], [wetWas, wetNow]] = [at(false), at(true)].map((m) => [of(m.nearest), of(m.engine)]);
    const arrow = svg("svg", { viewBox: "0 0 24 16", role: "img", "aria-label": "to" }, svg("path", { d: "M1 8h20M15 2l6 6-6 6", fill: "none", stroke: "currentColor", "stroke-width": 2.5 }));
    return el("div", {}, el("dt", {}, title, el("small", { textContent: what })), el("dd", { className: "step" }, el("span", { textContent: show(was) }), arrow, el("b", { textContent: show(now) })), el("dd", { className: "wet" }, el("b", { textContent: change(was, now) }), `In heavy rain: ${show(wetWas)} to ${show(wetNow)}, `, el("span", { className: "change", textContent: change(wetWas, wetNow) })));
  }));
  const [nearest, eta] = ["nearest", "eta"].map((rival) => { const runs = compareRuns(DATA.benchmark, rival).flat(); return `${runs.filter((v) => v > 0).length} of ${runs.length}`; });
  $("proof").replaceChildren("Orders delivered within 15 minutes: more than nearest rider in ", el("b", { textContent: `${nearest} test runs` }), ", and more than earliest arrival in ", el("b", { textContent: `${eta} test runs` }), ". These wins count only that. Earliest arrival loses fewer orders.");
}

/** Every one of the 240 test runs, so the few bad ones are not hidden in an average. */
function showRuns() {
  const { scenarios, seeds } = DATA.benchmark, runs = compareRuns(DATA.benchmark, "nearest"), all = runs.flat(), not = all.filter((v) => v <= 0).length, worse = all.filter((v) => v < 0).length;
  const wet = scenarios.reduce((n, s, i) => n + (s.rain ? runs[i].filter((v) => v <= 0).length : 0), 0), eta = compareRuns(DATA.benchmark, "eta").flat();
  setText($("runs-ahead"), all.length - not);
  setText($("runs-all"), all.length);
  setText($("runs-note"), `Only orders within 15 minutes count here, not lost orders. ${DATA.benchmark.runs} evenings in ${scenarios.length} situations, compared with nearest rider: ${worse} are worse and ${not - worse} are equal${not === wet ? ", all in heavy rain" : ""}. Compared with earliest arrival, ${eta.filter((v) => v > 0).length} of ${eta.length} are better.`);
  evenings($("chart-runs"), {
    name: `Test runs with more orders on time than nearest rider: ${all.length - not} of ${all.length}`,
    rows: scenarios.map((s, i) => ({
      label: `${s.surge} times, ${s.rain ? "heavy rain" : "dry"}`, note: `${runs[i].filter((v) => v > 0).length} of ${runs[i].length}`,
      cells: runs[i].map((v, n) => ({ kind: v > 0 ? "more" : v ? "fewer" : "same", lines: [`Evening ${seeds[0] + n}, orders on time`, `Nearest rider: ${s.onTimeByRun.nearest[n]}%`, `APP_NAME: ${s.onTimeByRun.engine[n]}%`] })),
    })),
  });
}

/** Six small charts with the same four rows. The best row of each is marked, also when it is not ours. */
function showMethods() {
  const { methods } = situation(), beaten = [];
  $("methods").replaceChildren(...MEASURES.map(({ title, what, of, show, more }) => {
    const values = METHODS.map((m) => of(methods[m])), most = Math.max(...values, 0.1), top = (more ? Math.max : Math.min)(...values), best = METHODS.filter((_, i) => show(values[i]) === show(top));
    if (!best.includes("engine")) beaten.push([title.toLowerCase(), best[0]]);
    return el("section", {}, el("h3", { textContent: title }), el("p", { textContent: `${what}. ${more ? "More" : "Less"} is better` }), el("dl", {}, ...METHODS.map((m, i) => {
      const line = el("div", { className: `${m === "engine" ? "ours" : ""}${best.includes(m) ? " best" : ""}` }, el("dt", { textContent: METHOD_NAMES[m] }), el("dd", {}, el("i", { style: `width:${(values[i] / most) * 100}%` }), el("b", { textContent: show(values[i]) }), ...(best.includes(m) ? [el("span", { textContent: "best" })] : [])));
      return line;
    })));
  }));
  const by = [...new Set(beaten.map(([, m]) => m))].map((m) => `${METHOD_NAMES[m].toLowerCase()} is better on ${list(beaten.filter(([, who]) => who === m).map(([what]) => what))}`);
  setText($("methods-note"), by.length ? `APP_NAME is not the best at everything. Here ${by.join(". And ")}.` : "");
}

/** On time against not lost, in every situation. Earliest arrival is the method that loses the fewest orders. */
function showTradeOff() {
  const { scenarios } = DATA.benchmark, loses = (m) => (s) => s.methods[m].lost.mean, fewer = scenarios.filter((s) => loses("eta")(s) < loses("engine")(s)).length;
  const worst = Math.max(...scenarios.map(loses("eta"))), wetSpoiled = scenarios.filter((s) => s.rain).map((s) => s.methods.eta.spoiled.mean);
  setText($("trade-note"), `Earliest arrival is better at accepting orders. It never refuses one, and it loses fewer than APP_NAME in ${fewer} of ${scenarios.length} situations: ${percent(Math.min(...scenarios.map(loses("eta"))))} to ${percent(worst)}, all of them cancelled. But more of its orders come late, and in heavy rain ${percent(Math.min(...wetSpoiled))} to ${percent(Math.max(...wetSpoiled))} arrive spoiled. APP_NAME gives up some orders, so that more of the others arrive within 15 minutes.`);
  const cell = (value, change) => el("td", {}, percent(value), ...(change ? [el("small", { textContent: change })] : []));
  $("trade-off").replaceChildren(...scenarios.map((s) => {
    const { eta, engine } = s.methods, here = s.surge === chosen.surge && s.rain === chosen.rain;
    return el("tr", { className: here ? "here" : "" }, Object.assign(el("th", { textContent: `${s.surge} times, ${s.rain ? "rain" : "dry"}` }), { scope: "row" }),
      ...["onTime", "lost"].flatMap((key) => [cell(eta[key].mean), cell(engine[key].mean, points(eta[key].mean, engine[key].mean))]));
  }));
}

function showLost() {
  const { methods } = situation(), PARTS = [["lostCancelled", "Cancelled", COLOURS.without], ["lostStock", "Out of stock", "#b9c6c9"], ["lostTurnedAway", "Refused early", "#b52a18"]];
  const refused = methods.engine.lostTurnedAway.mean;
  setText($("lost-note"), `Share of all orders. Customers cancel when the order is still in the store after ${SETTINGS.cancelMin} minutes. Only APP_NAME refuses orders early, when its best estimate is over ${SETTINGS.engine.turnAwayMin} minutes: ${refused < 0.05 ? "none here" : `${exact(refused)} here`}. No store closes in these evenings. On the live map one can, and then orders can be lost for that too.`);
  stacks($("chart-lost"), {
    rows: METHODS.map((m) => ({ label: METHOD_NAMES[m], strong: m === "engine", parts: PARTS.map(([key, name, colour]) => ({ name, colour, value: methods[m][key].mean })) })),
    max: Math.max(...METHODS.map((m) => methods[m].lost.mean), 5), show: percent, name: "Lost orders by reason, for the four methods",
  });
}

/** The results that are not good, next to the good ones. */
function showCosts() {
  const { nearest, engine } = situation().methods, { estimatedMin, tookMin } = DATA.ideas.situations.find((s) => s.surge === chosen.surge && s.rain === chosen.rain);
  const change = (key, show) => `${show(nearest[key].mean)} to ${show(engine[key].mean)}`, by = (key) => points(nearest[key].mean, engine[key].mean);
  const rows = [
    ["Areas without a surge", `${change("onTimeOtherAreas", percent)} on time`, `${by("onTimeOtherAreas")}. Their stores help the busy one, so some of their orders come later.`],
    ["Spoiled cold food", change("spoiled", exact), Math.abs(engine.spoiled.mean - nearest.spoiled.mean) < 0.5 ? `${by("spoiled")}, about the same as with nearest rider.` : `${by("spoiled")}. ${engine.spoiled.mean > nearest.spoiled.mean ? "More" : "Less"} than with nearest rider.`],
    ["Slowest 10% take at least", change("slowest10Min", (v) => `${Math.round(v)}`) + " minutes", "Fewer orders are lost, but more of them arrive late."],
    ["Too hopeful estimates", `${Math.round(estimatedMin)} planned, ${Math.round(tookMin)} real`, "Average minutes that the engine expected, and what it took."],
  ];
  $("costs").replaceChildren(...rows.map(([title, value, text]) => el("div", {}, el("dt", { textContent: title }), el("dd", { textContent: value }), el("dd", { className: "small", textContent: text }))));
}

/** The main answer: how many of 100 orders come on time, in dry weather and in heavy rain. */
const WEATHERS = [[false, "in dry weather"], [true, "in heavy rain"]];
function showOnTime() {
  if (!$("weathers").children.length) $("weathers").append(...WEATHERS.map(([, text]) => el("div", {}, el("h3", {}, el("b"), text), el("div", { className: "hundred" }), el("p"))));
  WEATHERS.forEach(([rain, text], i) => {
    const [heading, comb, note] = $("weathers").children[i].children, { nearest, engine } = situation(chosen.surge, rain).methods, [before, after] = [nearest, engine].map((m) => Math.round(m.onTime.mean));
    setText(heading.firstChild, after);
    honeycomb(comb, { before, after, name: `${after} of 100 orders on time with APP_NAME ${text}, ${before} without` });
    note.replaceChildren(el("b", { textContent: before }), " without APP_NAME");
  });
}

function showSurge() {
  const { surge, rain } = chosen, names = [WITHOUT, WITH];
  showCity(chosen);
  showOnTime();
  showMethods();
  showTradeOff();
  showLost();
  showCosts();
  $("play-it").href = `#live/${surge}x${rain ? "-rain" : ""}`;
  for (const node of document.querySelectorAll(".chosen-weather")) setText(node, `${surge} times the orders at Chembur, ${rain ? "in heavy rain" : "in dry weather"}`);

  const [without, ours] = playEvening(chosen).minutes, { onTime, spoiled, noticedMin } = DATA.ideas.situations.find((s) => s.surge === surge && s.rain === rain);
  setText($("waiting-note"), `The evening of the model above, across all 8 stores. It is the most typical of the ${DATA.benchmark.runs}. On average, APP_NAME notices a surge like this after ${noticedMin.toFixed(1)} minutes.`);
  overTime($("chart-waiting"), {
    lines: [{ name: WITHOUT, colour: COLOURS.without, values: without }, { name: WITH, colour: COLOURS.ours, values: ours }],
    time: timeAt, band: { ...SURGE, label: "Surge" }, name: "Orders waiting each minute, with and without APP_NAME", height: 330,
  });

  columns($("chart-ideas"), {
    groups: [["none", "No idea"], ["orders", "Share orders"], ["riders", "Share riders"], ["group", "Group orders"], ["pack", "Pack in time"]].map(([idea, label]) => ({ label, bars: [{ value: onTime[idea], colour: idea === "none" ? COLOURS.without : COLOURS.ours }] })),
    max: Math.max(...Object.values(onTime)), show: percent, steps: true, name: "Orders on time as the four ideas are switched on one after the other", height: innerWidth > 1000 ? 420 : 290,
  });
  const story = onTime.orders < onTime.none ? "In rain, sharing orders alone makes it worse. All four together still help. The numbers in the bars are percentage points." : `Together they lift it from ${percent(onTime.none)} to ${percent(onTime.pack)}. The numbers in the bars are percentage points.`;
  setText($("ideas-note"), `Orders on time as the ideas are switched on, one after the other. ${story} The last one is for cold food: ${spoiled.pack.toFixed(1)}% of orders spoil with it, ${spoiled.group.toFixed(1)}% before.`);

  moves($("chart-sizes"), {
    rows: [15, 20, 25].map((size) => { const [from, to] = pair("onTime", size); return { label: `${size} times the orders`, strong: size === surge, from, to }; }),
    max: 100, show: percent, names, name: "Orders on time for three sizes of surge",
  });

  const near = pair("onTimeSurgeArea"), far = pair("onTimeOtherAreas");
  moves($("chart-who"), {
    rows: [["Near the busy store", near], ["Everywhere else", far]].map(([label, [from, to]]) => ({ label, from, to })),
    max: 100, show: percent, names, name: "Orders on time near the busy store and everywhere else",
  });
  setText($("who-note"), `Orders on time. Near the busy store it is ${points(...near)}, everywhere else ${points(...far)}, because those stores help.`);
  showTable();
}

function showTable() {
  const cells = [["Orders on time", "onTime", percent], ["Near the busy store", "onTimeSurgeArea", percent], ["Everywhere else", "onTimeOtherAreas", percent], ["Lost orders", "lost", exact], ["Lost: cancelled", "lostCancelled", exact], ["Lost: out of stock", "lostStock", exact], ["Lost: refused early", "lostTurnedAway", exact], ["Delivered by the promised time", "keptPromise", percent], ["Minutes to deliver", "averageMin", (v) => v.toFixed(1)], ["Slowest 10% take at least, minutes", "slowest10Min", (v) => v.toFixed(1)], ["Spoiled cold food", "spoiled", exact], ["Rider time with nothing to do", "idleRiders", percent], ["Longest queue", "peakWaiting", whole]];
  const { methods } = situation();
  $("all-numbers").replaceChildren(...cells.map(([label, key, show]) => el("tr", {}, el("th", { scope: "row", textContent: label }), ...METHODS.map((m) => el("td", { textContent: show(methods[m][key].mean) })))));
}

/** Hands a file to the visitor. It is made here, from the numbers in this page. */
function download(name, text) {
  const link = el("a", { href: URL.createObjectURL(new Blob([text], { type: "text/csv" })), download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

function showData() {
  const { findings, stores } = DATA.web, facts = { orders: findings.orders.toLocaleString("en-US"), days: findings.days, stores: stores.length, areas: findings.hexagons };
  for (const node of document.querySelectorAll("[data-fact]")) setText(node, facts[node.dataset.fact]);
  for (const node of document.querySelectorAll(".run-count")) setText(node, DATA.benchmark.scenarios.length * DATA.benchmark.runs);
  $("csv-averages").addEventListener("click", () => download("surge-dispatch-benchmark-averages.csv", averagesCsv(DATA.benchmark)));
  $("csv-runs").addEventListener("click", () => download("surge-dispatch-benchmark-evenings.csv", runsCsv(DATA.benchmark)));
}

let showCity;
export function startDashboard() {
  showData();
  showCity = startCity();
  for (const input of document.querySelectorAll("#filters input")) {
    input.addEventListener("change", () => { chosen[input.name] = input.name === "rain" ? input.value === "true" : +input.value; showSurge(); });
  }
  let drawn = false;
  return () => { if (!drawn) { drawn = true; showKeyResults(); showRuns(); showSurge(); } };          // drawn on the first visit
}
