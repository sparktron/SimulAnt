// Where new and entombed ants appear, and how big a hatchling is drawn.
import { Ant } from '../ant.js';

// Minim workers (v0.119.0, docs/minim-workers-design.md): a colony's first
// workers are small, and later ones hatch larger until they are full size.
export const MINIM_SIZE = 0.75;
const MINIM_BIRTHS = 40;       // births up to here are minims
const MINIM_RAMP_BIRTHS = 40;  // and size grows evenly to 1 over this many more

/** Drawn body size of the colony's nth-born ant. Looks only. */
export function hatchBodySize(role, birthNumber) {
  if (role !== 'worker') return 1;
  const grown = Math.max(0, Math.min(1, (birthNumber - MINIM_BIRTHS) / MINIM_RAMP_BIRTHS));
  return MINIM_SIZE + (1 - MINIM_SIZE) * grown;
}

export function spawnNearNest(colony, role) {
  const { x: spawnX, y: spawnY } = findSpawnPoint(colony);
  const ant = new Ant(spawnX, spawnY, colony.rng, role);

  if (role === 'worker') {
    ant.workFocus = colony.workerFocusFor(ant);
  }
  ant.colonyId = colony.id;
  ant.originalBaseColor = colony.getAntBaseColor(role);
  ant.baseColor = ant.originalBaseColor;

  return ant;
}

// A passable tile in the starter nest below home, clamped to the world.
function findSpawnPoint(colony) {
  // Spawn in the tunnel/chamber, not in surrounding soil
  let spawnX = colony.homeX;
  let spawnY = colony.homeY + (colony.rng.int(6) + 2);  // 2-8 tiles below nest center

  // Try to find a passable location near the nest with wider search
  let found = false;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const tryX = colony.homeX + colony.rng.int(5) - 2;  // -2 to +2
    const tryY = colony.homeY + colony.rng.int(6) + 2;  // +2 to +7
    if (colony.world.isPassable(tryX, tryY)) {
      spawnX = tryX;
      spawnY = tryY;
      found = true;
      break;
    }
  }

  // Fallback: scan immediate area around nest center
  if (!found) {
    for (let dy = 2; dy <= 8; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        if (colony.world.isPassable(colony.homeX + dx, colony.homeY + dy)) {
          spawnX = colony.homeX + dx;
          spawnY = colony.homeY + dy;
          found = true;
          break;
        }
      }
      if (found) break;
    }
  }

  return {
    x: Math.max(0, Math.min(colony.world.width - 1, spawnX)),
    y: Math.max(0, Math.min(colony.world.height - 1, spawnY)),
  };
}

/**
 * Moves every ant standing on an impassable tile (e.g. a tunnel that Clear
 * World filled back in) to a free spot in the starter nest. Returns the
 * number of ants moved.
 */
export function relocateEntombedAnts(colony) {
  let moved = 0;
  for (const ant of colony.ants) {
    if (!ant.alive || colony.world.isPassable(ant.x, ant.y)) continue;
    const point = findSpawnPoint(colony);
    ant.x = point.x;
    ant.y = point.y;
    moved += 1;
  }
  if (moved > 0) colony.rebuildAntGridFromAnts();
  return moved;
}
