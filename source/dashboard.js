/*
 * dashboard.js: the numbers of a surge, with both ways of working side by side. They all come from the
 * same 40 benchmark evenings. The chart over time is one of them, played by the engine right here.
 */
import { columns, honeycomb, moves, overTime } from "./charts.js";
import { playEvening, SURGE, timeAt } from "./evening.js";
import { $, COLOURS, DATA, el, setText } from "./page.js";
import { startCity } from "./paper.js";

const WITHOUT = "Without APP_NAME", WITH = "With APP_NAME";
const chosen = { surge: 20, rain: false };
const percent = (v) => `${Math.round(v)}%`;
const situation = (surge = chosen.surge, rain = chosen.rain) => DATA.benchmark.scenarios.find((s) => s.surge === surge && s.rain === rain);
const pair = (key, surge) => { const { nearest, engine } = situation(surge).methods; return [nearest[key].mean, engine[key].mean]; };

const FIGURES = [
  { key: "lost", title: "Lost orders", what: "given up or refused", show: percent },
  { key: "peakWaiting", title: "Longest queue", what: "orders waiting at one moment, in all stores", show: (v) => Math.round(v) },
  { key: "averageMin", title: "Minutes to deliver", what: "from order to door", show: (v) => v.toFixed(1) },
];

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

/** Less is better for all three of these. */
function showFigures() {
  $("figures").replaceChildren(...FIGURES.map(({ key, title, what, show }) => {
    const values = pair(key), better = values[1] < values[0], most = Math.max(...values);
    const line = (value, i) => el("dd", { className: i ? "line ours" : "line", title: i ? WITH : WITHOUT }, Object.assign(el("i"), { style: `width:${(value / most) * 100}%` }), el("b", { textContent: show(value) }));
    const note = key === "averageMin" && !better ? "from order to door. People who gave up are not counted" : what;
    return el("div", {}, el("dt", {}, title, el("span", { className: better ? "better" : "worse", textContent: better ? "better" : "worse" })), el("dd", { className: "what", textContent: note }), ...values.map(line));
  }));
}

function showSurge() {
  const { surge, rain } = chosen, names = [WITHOUT, WITH];
  showCity(chosen);
  showOnTime();
  showFigures();
  for (const node of document.querySelectorAll(".chosen-weather")) setText(node, `${surge} times the orders, ${rain ? "in heavy rain" : "in dry weather"}`);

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
  const story = onTime.orders < onTime.none ? "In rain, sharing orders alone makes it worse. All four together still help." : `Together they lift it from ${percent(onTime.none)} to ${percent(onTime.pack)}.`;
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
  setText($("who-note"), `Near the busy store, ${Math.round(near[1]) - Math.round(near[0])} more of 100 orders come on time. Everywhere else it is ${Math.round(far[0]) - Math.round(far[1])} fewer, because those stores help.`);
  showTable();
}

function showTable() {
  const cells = [["Orders on time", "onTime", percent], ["Near the busy store", "onTimeSurgeArea", percent], ["Everywhere else", "onTimeOtherAreas", percent], ["Lost orders", "lost", percent], ["Minutes to deliver", "averageMin", (v) => v.toFixed(1)], ["Slowest 10%, minutes or more", "slowest10Min", (v) => v.toFixed(1)], ["Spoiled cold food", "spoiled", (v) => `${v.toFixed(1)}%`], ["Rider time with nothing to do", "idleRiders", percent], ["Most orders waiting", "peakWaiting", (v) => Math.round(v)]];
  const { nearest, simple, engine } = situation().methods;
  $("all-numbers").replaceChildren(...cells.map(([label, key, show]) => el("tr", {}, el("th", { scope: "row", textContent: label }), ...[nearest, simple, engine].map((m) => el("td", { textContent: show(m[key].mean) })))));
}

let showCity;
export function startDashboard() {
  showCity = startCity();
  for (const input of document.querySelectorAll("#filters input")) {
    input.addEventListener("change", () => { chosen[input.name] = input.name === "rain" ? input.value === "true" : +input.value; showSurge(); });
  }
  let drawn = false;
  return () => { if (!drawn) { drawn = true; showSurge(); } };          // drawn on the first visit
}
