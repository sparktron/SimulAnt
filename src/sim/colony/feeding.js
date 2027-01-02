// Mouth-to-mouth feeding (trophallaxis) between adults.
import { AntTileBuckets } from '../AntTileBuckets.js';
import { BASE_TICK_SECONDS } from './constants.js';

function isAlive(ant) {
  return ant.alive;
}

/*
    Trophallaxis: well-fed ant feeds an adjacent hungry ant.

    Each tick, every sufficiently-hungry ant looks at the 8 neighboring tiles
    for a donor whose hunger sits above trophallaxisDonorMinHungerFraction.
    A small amount of hunger transfers from donor to recipient (capped per
    tick). Recipients drive the search so the ant array iteration order is
    the only ordering decision and the result is deterministic.

    The goal is a survival-pressure release, not a primary feeding channel:
    transfer rates are small relative to nest-store eating. Real colonies
    use trophallaxis heavily; here it keeps soldiers, brood-area nurses, and
    stuck foragers alive across short food-access gaps.
*/
export function runTrophallaxis(colony, config) {
  const transferRate = config.trophallaxisRate ?? 0;
  if (transferRate <= 0) return;
  const dt = config.tickSeconds || BASE_TICK_SECONDS;
  const maxTransferThisTick = transferRate * dt;
  const used = config.exclusiveFoodContacts ? new Set() : null;
  const donorMinFraction = Math.max(0, Math.min(1, config.trophallaxisDonorMinHungerFraction ?? 0.6));
  const recipientMaxFraction = Math.max(0, Math.min(1, config.trophallaxisRecipientMaxHungerFraction ?? 0.4));
  const holdMin = Math.max(0, Math.floor(config.trophallaxisHoldMinTicks ?? 3));
  const holdMax = Math.max(holdMin, Math.floor(config.trophallaxisHoldMaxTicks ?? 5));

  // Tile buckets are built on the first recipient: positions and `alive`
  // do not change in this loop, so a late build holds what an early one
  // would (v0.83.9). Ants off integer tiles fall back to the keyed scan.
  const buckets = colony._trophallaxisBuckets ??= new AntTileBuckets();
  let built = false;
  for (let i = 0; i < colony.ants.length; i += 1) {
    const recipient = colony.ants[i];
    if (!recipient.alive || (used && !foodContactAvailable(colony, recipient, used))) continue;
    const recipientThreshold = recipient.hungerMax * recipientMaxFraction;
    if (recipient.hunger >= recipientThreshold) continue;
    if (!built) {
      if (!buckets.build(colony.ants, colony.world.width, colony.world.height, isAlive)) {
        runTrophallaxisByKey(colony, i, maxTransferThisTick, donorMinFraction, recipientMaxFraction, holdMin, holdMax, used);
        return;
      }
      built = true;
    }

    const members = buckets.ants;
    const next = buckets.next;
    let bestDonor = null;
    let bestSpare = 0;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let j = buckets.first(recipient.x + dx, recipient.y + dy); j >= 0; j = next[j]) {
          const candidate = members[j];
          if (candidate === recipient || !candidate.alive || (used && !foodContactAvailable(colony, candidate, used))) continue;
          const donorThreshold = candidate.hungerMax * donorMinFraction;
          if (candidate.hunger <= donorThreshold) continue;
          const spare = candidate.hunger - donorThreshold;
          if (spare > bestSpare) {
            bestSpare = spare;
            bestDonor = candidate;
          }
        }
      }
    }

    if (!bestDonor) continue;
    const capacity = recipient.hungerMax - recipient.hunger;
    const transfer = Math.min(maxTransferThisTick, bestSpare, capacity);
    if (transfer <= 0) continue;
    bestDonor.hunger -= transfer;
    recipient.hunger += transfer;
    if (used) { used.add(bestDonor); used.add(recipient); }
    beginFeedHold(colony, bestDonor, recipient, holdMin, holdMax);
  }
}

function foodContactAvailable(colony, ant, used) {
  return !used.has(ant) && !ant.inDuel && !ant.trappedBy && !ant.haulingPreyId
    && !(ant._feedHoldLeft > 0) && !(ant._feedCooldown > 0);
}

// v0.97.0: underground feeders stop face to face for a few ticks (the
// transfer itself is unchanged). A cooldown after each hold keeps tunnels
// from jamming: no ant can be held twice within TROPHALLAXIS_COOLDOWN_TICKS.
function beginFeedHold(colony, donor, recipient, holdMin, holdMax) {
  if (holdMax <= 0 || donor._feedHoldLeft > 0 || recipient._feedHoldLeft > 0
      || donor._feedCooldown > 0 || recipient._feedCooldown > 0) return;
  if (!colony.world.isUndergroundTile(recipient.x, recipient.y) || !colony.world.isUndergroundTile(donor.x, donor.y)) return;
  for (const ant of [donor, recipient]) if (ant.inDuel || ant.trappedBy || ant.haulingPreyId) return;
  const ticks = holdMin + colony.rng.int(holdMax - holdMin + 1);
  if (ticks <= 0) return;
  for (const [ant, other] of [[donor, recipient], [recipient, donor]]) {
    ant._feedHoldLeft = ticks;
    ant._feedPartnerX = other.x;
    ant._feedPartnerY = other.y;
    if (other.x !== ant.x || other.y !== ant.y) ant.theta = Math.atan2(other.y - ant.y, other.x - ant.x);
  }
}

// The pre-v0.83.9 keyed scan, from recipient index `start` on.
function runTrophallaxisByKey(colony, start, maxTransferThisTick, donorMinFraction, recipientMaxFraction, holdMin = 0, holdMax = 0, used = null) {
  const locMap = new Map();
  for (let i = 0; i < colony.ants.length; i += 1) {
    const ant = colony.ants[i];
    if (!ant.alive) continue;
    const key = `${ant.x},${ant.y}`;
    let bucket = locMap.get(key);
    if (!bucket) {
      bucket = [];
      locMap.set(key, bucket);
    }
    bucket.push(ant);
  }

  for (let i = start; i < colony.ants.length; i += 1) {
    const recipient = colony.ants[i];
    if (!recipient.alive || (used && !foodContactAvailable(colony, recipient, used))) continue;
    const recipientThreshold = recipient.hungerMax * recipientMaxFraction;
    if (recipient.hunger >= recipientThreshold) continue;

    let bestDonor = null;
    let bestSpare = 0;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = locMap.get(`${recipient.x + dx},${recipient.y + dy}`);
        if (!bucket) continue;
        for (let b = 0; b < bucket.length; b += 1) {
          const candidate = bucket[b];
          if (candidate === recipient || !candidate.alive || (used && !foodContactAvailable(colony, candidate, used))) continue;
          const donorThreshold = candidate.hungerMax * donorMinFraction;
          if (candidate.hunger <= donorThreshold) continue;
          const spare = candidate.hunger - donorThreshold;
          if (spare > bestSpare) {
            bestSpare = spare;
            bestDonor = candidate;
          }
        }
      }
    }

    if (!bestDonor) continue;
    const capacity = recipient.hungerMax - recipient.hunger;
    const transfer = Math.min(maxTransferThisTick, bestSpare, capacity);
    if (transfer <= 0) continue;
    bestDonor.hunger -= transfer;
    recipient.hunger += transfer;
    if (used) { used.add(bestDonor); used.add(recipient); }
    beginFeedHold(colony, bestDonor, recipient, holdMin, holdMax);
  }
}
