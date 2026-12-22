// Rendering-only cues that make ants read as living animals (v0.88.0): newly
// emerged (callow) workers are pale and darken over their first days, ants
// at a dig front bob and kick up soil, and an ant caught in an ant-lion pit
// struggles. Nothing here touches simulation state.

// Callows stay pale for the first 15% of their lifespan.
const CALLOW_FRACTION = 0.15;
// Washed-out tan that a fresh worker's cuticle starts from. Mixed at most
// half way, so callows still stand out against pale chamber floors.
const CALLOW_TINT = [217, 198, 160];
const CALLOW_MIX = 0.5;

/**
 * How pale an ant is, from 1 (just emerged) to 0 (fully dark), in quarter
 * steps so sprite caches keyed by colour stay small.
 */
export function callowLevel(ant) {
  if (!ant || ant.role === 'queen' || !(ant.maxAge > 0) || !Number.isFinite(ant.age)) return 0;
  const fresh = 1 - ant.age / (ant.maxAge * CALLOW_FRACTION);
  if (fresh <= 0) return 0;
  return Math.min(1, Math.ceil(fresh * 4) / 4);
}

const paleCache = new Map();
/** Mixes a #rrggbb colour toward the callow tint. Other formats pass through. */
export function paleColor(color, level) {
  if (!level || typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const key = `${color}|${level}`;
  let pale = paleCache.get(key);
  if (pale) return pale;
  const k = level * CALLOW_MIX;
  const channel = (i) => {
    const value = Number.parseInt(color.slice(1 + i * 2, 3 + i * 2), 16);
    return Math.round(value + (CALLOW_TINT[i] - value) * k).toString(16).padStart(2, '0');
  };
  pale = `#${channel(0)}${channel(1)}${channel(2)}`;
  paleCache.set(key, pale);
  return pale;
}

/** Fill style and strength used to wash a sprite toward the callow tint. */
export function callowWash(level) {
  return { style: `rgb(${CALLOW_TINT.join(',')})`, alpha: level * CALLOW_MIX };
}

function idPhase(id) {
  let h = 0;
  const text = String(id ?? '');
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
  return (h >>> 0) % 1000 / 1000 * Math.PI * 2;
}

/** Small per-frame draw offset: a digging bob or a trapped struggle. */
export function motionOffset(ant, now) {
  if (ant.state === 'DIG_AT_FRONT') {
    return [0, Math.sin(now / 90 + idPhase(ant.id)) * 0.14];
  }
  if (ant.state === 'TRAPPED') {
    const t = now / 45 + idPhase(ant.id);
    return [Math.sin(t * 1.7) * 0.28, Math.cos(t * 2.3) * 0.18];
  }
  return null;
}

/** Soil specks flicking up from an ant working a dig front. */
export function drawDigSpecks(ctx, ant, now) {
  if (ant.state !== 'DIG_AT_FRONT') return;
  const phase = idPhase(ant.id);
  ctx.fillStyle = '#9a6a3c';
  for (let i = 0; i < 3; i += 1) {
    // Each speck rises and falls on its own short arc, then restarts.
    const t = ((now / 420 + phase + i / 3) % 1 + 1) % 1;
    const side = Math.sin(phase * 3 + i * 2.1);
    const x = ant.x + 0.5 + side * (0.4 + t * 0.9);
    const y = ant.y + 0.3 - Math.sin(t * Math.PI) * 0.9;
    ctx.fillRect(x - 0.12, y - 0.12, 0.24, 0.24);
  }
}

/** Small enough to call a minim: nearer the minim size (0.75) than full size. */
export function isMinim(ant) {
  return ant.role === 'worker' && ant.bodySize < 0.875;
}

/**
 * Draws an ant through its skin at its body size, scaled about its tile centre.
 * Cargo and the selection ring scale with it.
 */
export function drawAntAtSize(ctx, skin, ant, colony, options) {
  const size = ant.bodySize ?? 1;
  if (size === 1) { skin.drawAnt(ctx, ant, colony, options); return; }
  const cx = ant.x + 0.5, cy = ant.y + 0.5;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(size, size);
  ctx.translate(-cx, -cy);
  skin.drawAnt(ctx, ant, colony, options);
  ctx.restore();
}
