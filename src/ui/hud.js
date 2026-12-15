export function updateHud(stats) {
  setText('modeIndicator', stats.viewMode);
  setText('hudTick', String(stats.tick));
  setText('hudTickTitle', String(stats.tick));
  setText('hudFpsTitle', String(Math.round(stats.fps)));
  setText('hudRunState', stats.paused ? 'PAUSED' : 'LIVE');
  setText('hudRunChip', stats.paused ? 'PAUSED' : 'LIVE');
  setText('hudAntsChip', `${stats.ants + asNonNegativeInt(stats.redAnts)} / ${Number.isFinite(stats.antCap) ? stats.antCap * 2 : '—'}`);
  setText('hudFoodChip', formatNumber(stats.foodStored));
  setText('hudQueenChip', `${Math.round(stats.queenHealth)}%`);
  const seasonText = stats.clock?.season ? ` · ${stats.clock.season}` : '';
  const clockText = stats.clock ? `${seasonText} · ${stats.clock.time} · ${Math.round(stats.clock.tempC)}°C` : '';
  setText('hudCanvasStatus', `${stats.viewMode} · ${stats.paused ? 'PAUSED' : 'LIVE'} · ${Number(stats.speed ?? 1).toFixed(1)}×${clockText}`);
  setText('hudCursor', stats.cursor ? `X ${stats.cursor.x} / Y ${stats.cursor.y}` : '');
  for (const [id, count] of Object.entries({ hudWorkers: stats.workers, hudSoldiers: stats.soldiers, hudBreeders: stats.breeders, hudNurses: stats.nurses, hudForagers: stats.foragers, hudDiggers: stats.diggers })) {
    const bar = document.getElementById(`${id}Bar`);
    if (bar) bar.style.width = `${Math.min(100, asNonNegativeInt(count) / Math.max(1, stats.ants) * 100)}%`;
  }
  setText('hudAnts', `${stats.ants}`);
  setText('hudRedAnts', `${asNonNegativeInt(stats.redAnts)}`);
  const surface = asNonNegativeInt(stats.antsSurface);
  const underground = asNonNegativeInt(stats.antsUnderground);
  setText('hudAntLocation', `${surface} / ${underground}`);
  setText('hudRedAntLocation', `${asNonNegativeInt(stats.redSurface)} / ${asNonNegativeInt(stats.redUnderground)}`);
  setText('hudRedFood', formatNumber(stats.redFood));
  setText('hudRedQueenHealth', stats.redQueenAlive === false ? 'Dead' : formatNumber(stats.redQueenHealth));
  for (const cause of ['starvation', 'oldAge', 'hazard', 'combat', 'predation', 'other']) {
    setText(`hudBlackDeath${cause}`, String(asNonNegativeInt(stats.blackDeathsByCause?.[cause])));
    setText(`hudRedDeath${cause}`, String(asNonNegativeInt(stats.redDeathsByCause?.[cause])));
  }

  const ant = stats.selectedAnt;
  const cargo = ant?.carrying;
  setText('antInspector', ant
    ? [
        [ant.role, ant.role === 'worker' && ant.workFocus].filter(Boolean).join(' · '),
        ant.state.toLowerCase().replaceAll('_', ' '),
        `Hunger ${Math.round(ant.hunger / ant.hungerMax * 100)}% · Health ${Math.round(ant.health / ant.healthMax * 100)}%`,
        `Age ${Math.round(ant.age).toLocaleString()} / ${ant.maxAge.toLocaleString()} ticks`,
        cargo ? `Cargo ${cargo.type.replaceAll('-', ' ')} ${formatNumber(cargo.pelletNutrition ?? cargo.amount ?? 1)}` : 'Cargo empty',
      ].join('\n')
    : 'Click an ant to inspect it.');
  setText('hudWorkers', `${stats.workers}`);
  setText('hudSoldiers', `${stats.soldiers}`);
  setText('hudBreeders', `${asNonNegativeInt(stats.breeders)}`);

  const workers = asNonNegativeInt(stats.workers);
  let jobsForage = Number.isFinite(stats.jobsForage) ? asNonNegativeInt(stats.jobsForage) : workers;
  let jobsDig = Number.isFinite(stats.jobsDig) ? asNonNegativeInt(stats.jobsDig) : 0;
  let jobsNurse = Number.isFinite(stats.jobsNurse) ? asNonNegativeInt(stats.jobsNurse) : 0;
  let nurses = Number.isFinite(stats.nurses) ? asNonNegativeInt(stats.nurses) : jobsNurse;

  // Guard against inconsistent producer payloads where workers are set but jobs are all zero.
  if (workers > 0 && jobsForage + jobsDig + jobsNurse === 0) {
    jobsForage = workers;
    jobsDig = 0;
    jobsNurse = 0;
    nurses = 0;
  }

  setText('hudNurses', `${nurses}`);
  setText('hudForagers', `${jobsForage}`);
  setText('hudDiggers', `${jobsDig}`);
  setText('hudJobs', `${jobsForage} / ${jobsDig} / ${jobsNurse}`);
  setText('hudFood', formatNumber(stats.foodStored));
  setText('hudBootstrapFood', formatBootstrap(stats.virtualFoodRemaining, stats.virtualFoodInitial));
  setText('hudQueenHealth', stats.queenAlive === false ? 'Dead' : formatNumber(stats.queenHealth));
  setText('hudFps', Math.round(stats.fps).toString());
  setText('hudDig', stats.digStatus || 'AUTO-DIG: OFF');

  const pher = stats.pherStats || { maxFood: 0, maxHome: 0, avgFood: 0, avgHome: 0 };
  setText('hudPherMax', `F:${Math.round(pher.maxFood)} H:${Math.round(pher.maxHome)}`);
  setText('hudPherAvg', `F:${Math.round(pher.avgFood)} H:${Math.round(pher.avgHome)}`);
  setText('hudFollow', `F:${stats.followingFood || 0} H:${stats.followingHome || 0}`);
  const healthStats = normalizeHealthStats(stats.antHealthStats);
  setText(
    'hudHealthStats',
    `MIN:${formatNumber(healthStats.min)} AVG:${formatNumber(healthStats.avg)} MAX:${formatNumber(healthStats.max)}`,
  );

  const hasSelectedAnt = Number.isFinite(stats.selectedAntHealth);
  const selectedAntHealth = hasSelectedAnt ? clampPercent(stats.selectedAntHealth) : 0;
  const blackColonyHealth = Number.isFinite(stats.blackColonyHealth)
    ? clampPercent(stats.blackColonyHealth)
    : 0;

  setText('healthFocusLabel', 'SEL');
  setBar(
    'healthYellow',
    selectedAntHealth,
    hasSelectedAnt ? `${formatNumber(selectedAntHealth)}% health` : 'No ant selected',
  );
  setBar('healthBlack', blackColonyHealth, `${formatNumber(blackColonyHealth)}% average health`);

  const redColonyHealth = Number.isFinite(stats.redColonyHealth)
    ? clampPercent(stats.redColonyHealth)
    : 0;
  setBar('healthRed', redColonyHealth, `${formatNumber(redColonyHealth)}% average health`);
  const redBar = document.getElementById('healthRed');
  if (redBar && typeof redBar.removeAttribute === 'function') {
    redBar.removeAttribute('aria-disabled');
  }

  setText('hudDeaths', `${asNonNegativeInt(stats.deaths)}`);
  const byCause = stats.deathsByCause || {};
  setText(
    'hudDeathsByCause',
    `S:${asNonNegativeInt(byCause.starvation)} `
      + `A:${asNonNegativeInt(byCause.oldAge)} `
      + `H:${asNonNegativeInt(byCause.hazard)} `
      + `C:${asNonNegativeInt(byCause.combat)} `
      + `P:${asNonNegativeInt(byCause.predation)} `
      + `O:${asNonNegativeInt(byCause.other)}`,
  );
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, value));
}

function normalizeHealthStats(value) {
  const min = Number.isFinite(value?.min) ? value.min : 0;
  const avg = Number.isFinite(value?.avg) ? value.avg : 0;
  const max = Number.isFinite(value?.max) ? value.max : 0;
  return { min, avg, max };
}

function asNonNegativeInt(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

function formatNumber(value) {
  const number = Number.isFinite(value) ? value : 0;
  return number.toFixed(1);
}

// Bootstrap food is the queen-starter ration the colony begins with. Once it
// drains the colony is exposed to its real steady-state economy — surfacing
// the percentage remaining lets the user notice the transition.
function formatBootstrap(remaining, initial) {
  const rem = Number.isFinite(remaining) ? Math.max(0, remaining) : 0;
  const init = Number.isFinite(initial) && initial > 0 ? initial : 0;
  if (init <= 0) return 'depleted';
  const pct = Math.round((rem / init) * 100);
  if (rem <= 0) return `depleted (0 / ${init.toFixed(0)})`;
  return `${pct}% (${rem.toFixed(0)} / ${init.toFixed(0)})`;
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function setBar(id, valuePercent, valueText) {
  const el = document.getElementById(id);
  if (el) {
    el.style.height = `${valuePercent}%`;
    if (typeof el.setAttribute === 'function') {
      el.setAttribute('aria-valuenow', String(Math.round(valuePercent)));
      if (valueText) el.setAttribute('aria-valuetext', valueText);
    }
  }
}
