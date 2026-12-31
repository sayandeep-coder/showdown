/*
 * app.js: the three pages of the site. The dashboard opens first, and its banner leads to the live map.
 * The address after the # says what is open, so back, forward and links work as usual.
 */
import { hideTip, honeycomb } from "./charts.js";
import { startDashboard } from "./dashboard.js";
import { distance, SETTINGS } from "./engine.js";
import { buildLive, showLive } from "./live.js";
import { $, DATA, setText } from "./page.js";
import { drawPictures } from "./pictures.js";

const TITLES = { dashboard: "Dashboard, APP_NAME", live: "Live map, APP_NAME", how: "How it works, APP_NAME" };
const showDashboard = startDashboard();

function openPage() {
  const [wanted, situation] = location.hash.slice(1).split("/"), page = wanted in TITLES ? wanted : "dashboard", first = !document.body.dataset.open;      // for example #live/20x
  for (const section of document.querySelectorAll("[data-page]")) section.hidden = section.dataset.page !== page;
  for (const link of document.querySelectorAll("nav a")) {
    if (link.hash === `#${page}`) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  }
  document.title = TITLES[page];
  document.body.dataset.open = page;
  hideTip();
  if (page === "dashboard") showDashboard();
  showLive(page === "live", situation);
  scrollTo({ top: 0, behavior: "instant" });
  lookAtIdeas();
  if (!first) $("main").focus({ preventScroll: true });          // the keyboard goes on from the top of the new page
}

/** What the 40 benchmark evenings show for 20 times the orders in dry weather. */
const usual = DATA.ideas.situations.find((s) => s.surge === 20 && !s.rain);

/** The four ideas quote the benchmark evenings and the map. The page has no numbers of its own. */
function fillIdeas() {
  const store = (name) => DATA.web.stores.find((s) => s.name === name);
  const km = DATA.web.roads.km(store("Ghatkopar East"), store("Chembur"));
  const values = { km, ride: (km / SETTINGS.riderKmh) * 60, nearOrders: usual.near, elsewhere: usual.elsewhere, moved: usual.moved, runs: DATA.benchmark.runs, turnAway: SETTINGS.engine.turnAwayMin, speed: SETTINGS.riderKmh, rainRide: (SETTINGS.rain.travelFactor - 1) * 100 };
  const exact = { spoiledBefore: usual.spoiled.group.toFixed(1), spoiledAfter: usual.spoiled.pack.toFixed(1) };
  for (const node of document.querySelectorAll("[data-value]")) setText(node, exact[node.dataset.value] ?? Math.round(values[node.dataset.value]));
}

/** The honeycomb beside the ideas counts the orders on time with every idea up to the one on the screen. */
function followIdeas() {
  const { onTime } = usual, order = ["none", "orders", "riders", "group", "pack"], list = [...document.querySelectorAll("[data-idea]")];
  const notes = { none: "Without APP_NAME, every store works alone.", orders: "With shared orders", riders: "With shared orders and riders", group: "With grouped orders too", pack: "With all four ideas" };
  let now = null;
  const show = (idea) => {
    if (idea === now) return;
    now = idea;
    const [first, after] = [onTime.none, onTime[idea]].map(Math.round), step = after - Math.round(onTime[order[order.indexOf(idea) - 1]] ?? after);
    setText($("meter"), after);
    honeycomb($("meter-comb"), { before: first, after, across: 20, name: `${after} of 100 orders on time` });
    setText($("meter-note"), idea === "none" ? notes.none : `${notes[idea]}: ${step ? `${Math.abs(step)} ${step > 0 ? "more" : "fewer"} than before` : "the same as before"}${idea === "pack" && usual.spoiled.pack < usual.spoiled.group ? ", but less cold food spoils" : ""}.`);
    list.forEach((li) => li.classList.toggle("now", li.dataset.idea === idea));
  };
  const look = () => {
    if (document.body.dataset.open !== "how") return;
    const line = innerHeight * 0.62, passed = scrollY < 60 ? [] : list.filter((li) => li.getBoundingClientRect().top < line);
    show(passed.length ? passed.at(-1).dataset.idea : "none");
  };
  addEventListener("scroll", look, { passive: true });
  addEventListener("resize", look);
  return look;
}

fillIdeas();
const lookAtIdeas = followIdeas();
drawPictures();
buildLive();
openPage();
const calm = matchMedia("(prefers-reduced-motion: reduce)");
addEventListener("hashchange", () => { 
  if (!document.startViewTransition || calm.matches) return openPage();
  const change = document.startViewTransition(openPage);
  for (const part of [change.ready, change.finished]) part.catch(() => {});          // a quick second click skips the move, and that is fine
});
document.querySelector(".skip").addEventListener("click", (e) => { e.preventDefault(); $("main").focus(); });
