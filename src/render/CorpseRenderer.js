// Small stable offset per corpse id, so bodies dropped on the same refuse-pile
// tile spread into a visible heap instead of drawing as one.
function pileOffset(id) {
  let h = 0;
  const text = String(id ?? '');
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
  return [((h & 0xff) / 255 - 0.5) * 0.6, (((h >> 8) & 0xff) / 255 - 0.5) * 0.6];
}

export function drawCorpses(ctx, colony, world, underground) {
  for (const corpse of colony.corpses ?? []) {
    if ((corpse.y > world.nestY) !== underground) continue;
    const [ox, oy] = corpse.midden ? pileOffset(corpse.id) : [0, 0];
    ctx.fillStyle = corpse.midden ? '#4b3b44' : (corpse.buried ? '#594535' : '#574755');
    ctx.fillRect(corpse.x + 0.18 + ox, corpse.y + 0.33 + oy, 0.65, 0.36);
  }
  for (const ant of colony.ants) {
    if (ant.carrying?.type !== 'corpse' || (ant.y > world.nestY) !== underground) continue;
    ctx.fillStyle = '#a19098';
    ctx.fillRect(ant.x + 0.75, ant.y + 0.35, 0.48, 0.36);
  }
}
