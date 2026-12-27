/*
 * pictures.js: the drawings on the page How it works. They explain the ideas. They are not results.
 *
 * Everything stands on a street. "from" is where a bag or bike starts. When a picture scrolls into
 * view, it moves from there to its place once.
 */
import { $, svg } from "./page.js";

const TAR = "#141b1e", WHITE = "#fff", TAXI = "#f2b100", KRAFT = "#cfa26a", GLASS = "#cbdde1", COAT = "#0b4a66";
const line = (d, width = 3, stroke = TAR) => svg("path", { d, fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" });
const shape = (d, fill, width = 3) => svg("path", { d, fill, stroke: TAR, "stroke-width": width, "stroke-linejoin": "round" });

/** Puts a drawing on the picture. y is where it touches the ground. */
function put(drawing, x, y, { size = 1, from = null, wait = 0 } = {}) {
  const inner = svg("g", from ? { class: "move", style: `--dx:${from[0]}px;--dy:${from[1]}px;--wait:${wait}s` } : {}, svg("g", { transform: `scale(${size})` }, drawing));
  return svg("g", { transform: `translate(${x} ${y})` }, inner);
}

/** A small shop front, 150 wide and 150 high. */
function shop(name, busy = false) {
  const stripes = [0, 1, 2, 3, 4].map((i) => {
    const x = -75 + i * 30;
    return shape(`M${x} -116h30v26a15 13 0 0 1-30 0z`, i % 2 ? WHITE : busy ? TAR : TAXI);
  });
  const text = svg("text", { x: 0, y: -127, "text-anchor": "middle", fill: WHITE, "font-size": 17, "font-weight": 700 }, name);
  return svg("g", {},
    shape("M-66 -108h132v108h-132z", WHITE),
    shape("M-52 -72h54v36h-54z", GLASS), shape("M20 -72h34v72h-34z", busy ? "#e9d9bd" : GLASS), line("M46 -36v6"),
    ...stripes, svg("rect", { x: -70, y: -146, width: 140, height: 28, rx: 3, fill: TAR }), text);
}

/** A paper bag with one order, 24 wide and 30 high. */
const bag = () => svg("g", {}, shape("M-12 -24h24v24h-24z", KRAFT, 2.5), line("M-5 -24v-4a5 5 0 0 1 10 0v4", 2.5), line("M-12 -16h24", 1.5));

/** A rider on a scooter, facing right, 104 wide. The box is the size of the load. */
function bike({ riding = true, load = 0 } = {}) {
  const wheel = (x) => svg("g", {}, svg("circle", { cx: x, cy: -11, r: 11, fill: TAR }), svg("circle", { cx: x, cy: -11, r: 4.5, fill: "#b9c5c7" }));
  const number = load ? svg("text", { x: -36, y: -45, "text-anchor": "middle", "font-size": 21, "font-weight": 800, fill: TAR }, load) : null;
  const rider = riding ? [
    line("M-6 -40L14 -38L16 -18", 9, "#33454c"),
    line("M-6 -42L2 -68", 17, COAT), line("M3 -64L27 -52", 7, COAT),
    svg("circle", { cx: 7, cy: -84, r: 11, fill: TAXI, stroke: TAR, "stroke-width": 3 }), line("M9 -84h9", 4)] : [];
  return svg("g", {}, wheel(-32), wheel(38),
    shape("M-46 -22q4 -14 18 -14h26q6 0 8 8l2 8h14l8 -30h8l4 26h-14l-4 8h-46a14 14 0 0 0-24 -2z", WHITE), line("M24 -56l12 -4M30 -56l8 34", 4),
    shape("M-54 -66h36v30h-36z", TAXI), number, ...rider);
}

const house = (roof) => svg("g", {}, shape("M-30 -46h60v46h-60z", WHITE), shape("M-38 -44L0 -78L38 -44z", roof), shape("M-8 -28h18v28h-18z", TAR), shape("M-24 -36h12v12h-12z", GLASS, 2));

const road = (width, y, height) => svg("g", {}, svg("rect", { x: 0, y, width, height, fill: TAR }), svg("path", { d: `M0 ${y + height / 2}H${width}`, stroke: WHITE, "stroke-width": 3, "stroke-dasharray": "26 22", opacity: 0.75 }));

/** A heap of bags beside x, widest at the bottom. */
function heap(x, y, rows, size = 1) {
  const bags = [];
  rows.forEach((n, row) => { for (let i = 0; i < n; i++) bags.push(put(bag(), x + (i - (n - 1) / 2) * 27 * size, y - row * 25 * size, { size })); });
  return bags;
}

const picture = (width, height, label, ...parts) => svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": label }, ...parts);

const arrow = (d) => svg("g", {}, line(d, 4), null);

function shareOrders() {
  const y = 232;
  return picture(620, 290, "Bags move from Chembur to the two stores next door.", road(620, y, 58),
    put(shop("Ghatkopar East"), 98, y), put(shop("Chembur", true), 310, y), put(shop("Ghatkopar West"), 522, y),
    arrow("M262 60C230 28 190 28 156 52M156 52l4 -15M156 52l16 1"), arrow("M358 60C390 28 430 28 464 52M464 52l-4 -15M464 52l-16 1"),
    ...[0, 1, 2].map((i) => put(bag(), 182 + (i % 2) * 27, y - (i > 1 ? 25 : 0), { from: [92 - (i % 2) * 6, 0], wait: 0.15 * i })),
    ...[0, 1, 2].map((i) => put(bag(), 411 + (i % 2) * 27, y - (i > 1 ? 25 : 0), { from: [-92 + (i % 2) * 6, 0], wait: 0.15 * i + 0.1 })));
}

function shareRiders() {
  const y = 232;
  return picture(620, 290, "Riders leave a quiet store and ride to the busy one.", road(620, y, 58),
    put(shop("Ghatkopar East"), 98, y), put(shop("Chembur", true), 522, y), ...heap(424, y, [2, 1]),
    arrow("M196 96H396M396 96l-13 -9M396 96l-13 9"),
    put(bike(), 236, y, { from: [-120, 0], wait: 0.25 }), put(bike(), 346, y, { from: [-150, 0] }));
}

function groupOrders() {
  const y = 232, at = [300, 426, 552];
  return picture(620, 290, "One rider carries three orders to three houses on the same road.", road(620, y, 58),
    ...at.map((x, i) => put(house(i % 2 ? TAR : TAXI), x, y)),
    ...at.map((x) => svg("g", {}, svg("circle", { cx: x, cy: y - 108, r: 17, fill: TAR }), svg("text", { x, y: y - 101, "text-anchor": "middle", fill: WHITE, "font-size": 20, "font-weight": 800 }, at.indexOf(x) + 1))),
    line(`M176 ${y - 108}H278M322 ${y - 108}H404M448 ${y - 108}H530`, 4),
    put(bike({ load: 3 }), 140, y, { size: 1.35, from: [-110, 0] }));
}

/** A cold bag with a snowflake on it. */
const coldBag = () => svg("g", {}, shape("M-19 -40h38v40h-38z", GLASS), line("M-8 -40v-5a8 8 0 0 1 16 0v5"), line("M0 -31v22M-9.500 -25.500l19 11M9.500 -25.500l-19 11", 2.5, COAT));

function packInTime() {
  const y = 232, clock = [310, 74], hand = (turn, length, width) => { const t = (turn * Math.PI) / 180; return line(`M${clock[0]} ${clock[1]}L${clock[0] + length * Math.sin(t)} ${clock[1] - length * Math.cos(t)}`, width); };
  const ticks = [0, 90, 180, 270].map((turn) => { const [a, b] = [Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)]; return line(`M${clock[0] + 29 * a} ${clock[1] - 29 * b}L${clock[0] + 34 * a} ${clock[1] - 34 * b}`); });
  return picture(620, 290, "A rider is nearly at the store. The cold bag comes out just now.", road(620, y, 58),
    put(shop("Chembur", true), 504, y),
    svg("circle", { cx: clock[0], cy: clock[1], r: 42, fill: WHITE, stroke: TAR, "stroke-width": 4 }), ...ticks, hand(300, 18, 5), hand(48, 27, 4),
    line(`M206 ${y - 66}H352M352 ${y - 66}l-13 -9M352 ${y - 66}l-13 9`, 4),
    put(bike(), 140, y, { size: 1.35, from: [-190, 0] }), put(coldBag(), 402, y, { from: [92, 0], wait: 0.7 }));
}

/** Fills the pictures in, and lets each one move once when it is first seen. */
export function drawPictures() {
  const scenes = { "picture-orders": shareOrders, "picture-riders": shareRiders, "picture-group": groupOrders, "picture-pack": packInTime };
  for (const [id, draw] of Object.entries(scenes)) $(id).replaceChildren(draw());
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const seen = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.remove("before"); seen.unobserve(e.target); } }), { threshold: 0.6 });
  for (const id of Object.keys(scenes)) { $(id).classList.add("before"); seen.observe($(id)); }
}
