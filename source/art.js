/*
 * art.js: everything drawn by hand, in code. Bikes from above, stores and rain.
 *
 * A bike is drawn once for each look it can have, then stamped wherever it is needed. That keeps
 * 128 detailed bikes at 60 frames per second.
 */

export const COLOUR = {
  tar: "#141b1e", white: "#eff3f1", taxi: "#f2b100", flood: "#062c40", brake: "#c8321f", steel: "#56656a", grey: "#8a989c",
};

/** The rider's raincoat tells which method the bike works for. */
const COAT = { nearest: { coat: COLOUR.white, fold: "#c3cdcc" }, engine: { coat: COLOUR.taxi, fold: "#c98f00" } };

const LENGTH = 44;                    // a bike is drawn 44 units long, facing right

/** How long a bike is on screen. Larger than life, or nobody would see it. */
export const bikeSize = (scale) => Math.max(19, Math.min(84, 12 + 0.25 * scale));

export function createStamps() {
  const stamps = new Map();
  return (look, size, dpr) => {
    const key = `${look.method}${look.full}${look.parked}${Math.round(size)}@${dpr}`;
    if (!stamps.has(key)) {
      if (stamps.size > 120) stamps.clear();           // zooming makes many sizes
      stamps.set(key, drawStamp(look, size, dpr));
    }
    return stamps.get(key);
  };
}

function drawStamp(look, size, dpr) {
  const canvas = document.createElement("canvas");
  const side = Math.ceil(size * 1.9 * dpr);
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext("2d");
  ctx.translate(side / 2, side / 2);
  ctx.scale((size * dpr) / LENGTH, (size * dpr) / LENGTH);
  drawBike(ctx, look);
  return canvas;
}

function drawBike(ctx, { method, full, parked }) {
  const { coat, fold } = COAT[method];
  const shape = (fill, line, width, draw) => {
    ctx.beginPath(); draw();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (line) { ctx.strokeStyle = line; ctx.lineWidth = width; ctx.stroke(); }
  };
  ctx.lineCap = ctx.lineJoin = "round";

  if (!parked) {                      // headlight on the wet evening road
    const beam = ctx.createLinearGradient(20, 0, 40, 0);
    beam.addColorStop(0, "rgba(255,250,225,.62)");
    beam.addColorStop(1, "rgba(255,250,225,0)");
    shape(beam, null, 0, () => { ctx.moveTo(19, -2); ctx.lineTo(41, -10); ctx.lineTo(41, 10); ctx.lineTo(19, 2); });
  }
  shape("rgba(12,22,26,.26)", null, 0, () => ctx.ellipse(-1, 2.6, 21, 8.5, 0, 0, 7));       // shadow

  // wheels, the front one turned when parked
  shape("#0d1315", null, 0, () => ctx.roundRect(-22, -2.3, 12, 4.6, 2));
  ctx.save();
  ctx.translate(15.5, 0);
  if (parked) ctx.rotate(-0.5);
  shape("#0d1315", null, 0, () => ctx.roundRect(-5, -2, 11, 4, 1.9));
  shape(null, "#5d6b70", 0.9, () => { ctx.moveTo(-3, 0); ctx.lineTo(4, 0); });
  // handlebar, grips and mirrors
  shape(null, "#20292c", 1.9, () => { ctx.moveTo(-5.5, -9); ctx.quadraticCurveTo(-2, -6, -2.5, 0); ctx.quadraticCurveTo(-2, 6, -5.5, 9); });
  for (const s of [-1, 1]) {
    shape(null, "#0d1315", 2.8, () => { ctx.moveTo(-6.6, s * 9.4); ctx.lineTo(-4.4, s * 8.2); });
    shape(null, "#20292c", 0.8, () => { ctx.moveTo(-3.6, s * 6.4); ctx.lineTo(-1.2, s * 10.2); });
    shape("#c5d2d6", "#20292c", 0.7, () => ctx.ellipse(-1, s * 10.8, 1.3, 2.1, 0, 0, 7));
  }
  shape("#fff7d6", "#20292c", 0.7, () => ctx.ellipse(-0.4, 0, 1.9, 2.7, 0, 0, 7));           // headlight glass
  ctx.restore();

  // body: footboard, tank and seat
  shape("#39474c", "#0d1315", 0.9, () => {
    ctx.moveTo(13, -1.6); ctx.quadraticCurveTo(8, -5.6, 1, -4.8); ctx.lineTo(-11, -4.4); ctx.quadraticCurveTo(-15, 0, -11, 4.4);
    ctx.lineTo(1, 4.8); ctx.quadraticCurveTo(8, 5.6, 13, 1.6); ctx.closePath();
  });
  shape(parked ? coat : "#55666c", null, 0, () => ctx.ellipse(7, 0, 4, 2.6, 0, 0, 7));
  if (parked) shape("#1b2427", "#0d1315", 0.6, () => ctx.roundRect(-9, -3.6, 13, 7.2, 3.2));
  shape("#d8351f", null, 0, () => ctx.roundRect(-20.6, -2.6, 1.8, 5.2, 0.8));               // tail light

  if (!parked) drawRider(ctx, shape, coat, fold);
  drawBox(shape, ctx, full);
}

function drawRider(ctx, shape, coat, fold) {
  for (const s of [-1, 1]) {
    shape(null, COLOUR.tar, 4.6, () => { ctx.moveTo(-1, s * 3.6); ctx.lineTo(6, s * 5.4); });               // knees
    shape(null, COLOUR.tar, 5.2, () => { ctx.moveTo(1, s * 6); ctx.quadraticCurveTo(6, s * 10, 9.6, s * 8.4); });   // arm outline
    shape(null, coat, 3.7, () => { ctx.moveTo(1, s * 6); ctx.quadraticCurveTo(6, s * 10, 9.4, s * 8.4); });
    shape("#20292c", null, 0, () => ctx.arc(10.2, s * 8.2, 1.7, 0, 7));                                     // glove
  }
  shape(coat, COLOUR.tar, 0.9, () => {                                                                      // raincoat
    ctx.moveTo(4.6, 0); ctx.bezierCurveTo(5, -6, 2.6, -9, -0.6, -8.6); ctx.quadraticCurveTo(-6, -7.8, -7, -4.6);
    ctx.lineTo(-7, 4.6); ctx.quadraticCurveTo(-6, 7.8, -0.6, 8.6); ctx.bezierCurveTo(2.6, 9, 5, 6, 4.6, 0);
  });
  shape(null, fold, 0.9, () => { ctx.moveTo(-1.6, -7.4); ctx.quadraticCurveTo(-3.4, 0, -1.6, 7.4); });
  shape("#222c30", "#0b1113", 0.8, () => ctx.ellipse(2.4, 0, 5, 4.5, 0, 0, 7));                             // helmet
  shape(null, coat, 1.5, () => { ctx.moveTo(-2, 0); ctx.lineTo(4, 0); });
  shape("#9fb4bb", null, 0, () => { ctx.arc(2.6, 0, 4.4, -0.8, 0.8); ctx.quadraticCurveTo(4.6, 0, 5.6, -3.1); });   // visor
}

/** The delivery box. White and open for business with orders in it, dark and flat when empty. */
function drawBox(shape, ctx, full) {
  shape(full ? "#fbfcf8" : "#2c383c", COLOUR.tar, 1.2, () => ctx.roundRect(-21, -8.4, 15, 16.8, 2));
  if (full) shape(null, "#aab7b7", 0.8, () => { ctx.moveTo(-19.4, -6.4); ctx.lineTo(-7.6, -6.4); ctx.moveTo(-19.4, 6.4); ctx.lineTo(-7.6, 6.4); });
  else shape(null, "#5a6a6f", 0.9, () => { ctx.moveTo(-18, -5.4); ctx.lineTo(-9, 5.4); ctx.moveTo(-9, -5.4); ctx.lineTo(-18, 5.4); });
}

/** Distance from the middle of the bike to the middle of the box, as a share of its length. */
export const BOX_OFFSET = -13.5 / LENGTH;

// ===================================================================== wet road reflections

/** A soft upright smear of colour, like a lamp mirrored in wet tar. Drawn once per colour. */
export function createSmear(colour) {
  const canvas = document.createElement("canvas");
  canvas.width = 32; canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const down = ctx.createLinearGradient(0, 0, 0, 128);
  down.addColorStop(0, colour);
  down.addColorStop(0.35, colour);
  down.addColorStop(1, "transparent");
  ctx.fillStyle = down;
  ctx.fillRect(0, 0, 32, 128);
  const across = ctx.createLinearGradient(0, 0, 32, 0);
  across.addColorStop(0, "transparent");
  across.addColorStop(0.5, "#000");
  across.addColorStop(1, "transparent");
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = across;
  ctx.fillRect(0, 0, 32, 128);
  // Ripples break the reflection into bands.
  ctx.globalCompositeOperation = "destination-out";
  for (let y = 14; y < 128; y += 11) { ctx.globalAlpha = 0.25 + y / 220; ctx.fillRect(0, y, 32, 2 + y / 40); }
  return canvas;
}

// ===================================================================== rain

/** Light rain: thin slanted streaks, and rings where drops land. "strength" goes from 0 to 1. */
export function drawRain(ctx, width, height, seconds, strength) {
  const drops = Math.round((width * height) / 9000);
  ctx.lineWidth = 1;
  ctx.strokeStyle = `rgba(240,248,250,${0.5 * strength})`;
  ctx.beginPath();
  for (let i = 0; i < drops; i++) {
    const fall = 620 + (i % 7) * 60, length = 13 + (i % 5) * 4;
    const y = ((i * 197.3 + seconds * fall) % (height + 60)) - 30;
    const x = ((i * 313.7 - y * 0.18) % width + width) % width;
    ctx.moveTo(x, y);
    ctx.lineTo(x - length * 0.18, y + length);
  }
  ctx.stroke();
  for (let i = 0; i < drops / 3; i++) {
    const beat = seconds * 1.3 + i * 0.37, age = beat % 1, turn = Math.floor(beat);
    const x = ((i * 157.1 + turn * 271.3) % width), y = ((i * 89.7 + turn * 149.9) % height);
    ctx.strokeStyle = `rgba(240,248,250,${0.6 * strength * (1 - age)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 1 + age * 8, 0.6 + age * 4, 0, 0, 7);
    ctx.stroke();
  }
}
