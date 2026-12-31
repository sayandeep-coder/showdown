/*
 * page.js: small helpers every page shares, and the data that is embedded in the file.
 */
import { buildRoads } from "./engine.js";

export const $ = (id) => document.getElementById(id);
export const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
export const setText = (node, text) => { if (node.textContent !== String(text)) node.textContent = text; };
export const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

/** Makes an SVG node. A null child is left out. */
export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attrs)) if (value !== null && value !== undefined) node.setAttribute(name, value);
  node.append(...children.flat().filter((c) => c !== null && c !== undefined));
  return node;
}

const read = (id) => JSON.parse($(id).textContent);
export const DATA = { web: read("web-data"), map: read("map-data"), benchmark: read("benchmark"), ideas: read("ideas") };
DATA.web.areaNames = DATA.map.areaNames;           // so the engine's activity log can name real places
DATA.web.roads = buildRoads(DATA.map, DATA.web.stores);      // every ride in the engine follows these streets

export const COLOURS = { ours: "#f2b100", without: "#6f7f85", tar: "#141b1e", ink: "#0b4a66" };
