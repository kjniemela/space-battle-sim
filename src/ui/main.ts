// The app: the shipyard where a match is set up, and the screen a match is
// watched on. It owns the clock on the wall; the simulation only ever sees
// whole ticks.

import './style.css';
import { HULLS, HULL_LIST, WEAPONS } from '../data/hulls.ts';
import { TICK } from '../sim/core.ts';
import { BUDGET_DEFAULT, BUDGET_MAX, BUDGET_MIN, DOCTRINES, DOCTRINE_IDS, fleetCost, fleetProblem, randomFleet } from '../sim/fleet.ts';
import type { Doctrine, FleetSpec, HullDef, MountDef, Ship, World } from '../sim/types.ts';
import { SIDE_NAMES, TIME_LIMIT, createMatch, step, strength } from '../sim/world.ts';
import { ZOOM_STEP, ease, frame, settle, toWorld, wholeArena, zoomAt, type Camera, type View } from './camera.ts';
import { Effects, draw, hullSvg, sideColor } from './render.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ctx = canvas.getContext('2d')!;
const hud = document.querySelector<HTMLElement>('#hud')!;
const overlay = document.querySelector<HTMLElement>('#overlay')!;

// ------------------------------------------------------------------ terms

/** What the shipyard settles before a match. */
interface Terms {
  budget: number;
  /** Digits, or empty for a new seed each match. */
  seed: string;
  fleets: FleetSpec[];
}

const STORE = 'space-game.terms';

const defaultTerms = (): Terms => ({
  budget: BUDGET_DEFAULT,
  seed: '',
  fleets: [
    { doctrine: 'random', ships: ['cruiser', 'frigate', 'corvette', 'scout'] },
    { doctrine: 'random', ships: ['battleship', 'frigate', 'scout'] },
  ],
});

function loadTerms(): Terms {
  try {
    const kept = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Terms | null;
    const sound =
      kept !== null &&
      Number.isFinite(kept.budget) &&
      typeof kept.seed === 'string' &&
      Array.isArray(kept.fleets) &&
      kept.fleets.length === 2 &&
      kept.fleets.every((fleet) => Array.isArray(fleet.ships) && fleet.ships.every((id) => HULLS[id]) && (fleet.doctrine === 'random' || DOCTRINES[fleet.doctrine]));
    if (sound) return kept;
  } catch {
    // Nothing kept, or nothing readable: start from the defaults.
  }
  return defaultTerms();
}

let terms = loadTerms();

function keepTerms(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(terms));
  } catch {
    // Private windows may refuse. The match still runs.
  }
}

const newSeed = (): number => 1 + Math.floor(Math.random() * 999_999_999);

// ------------------------------------------------------------------ state

let world: World | null = null;
let fx = new Effects();
/** The match behind the shipyard, flown for show: no HUD, and another follows it. */
let backdrop = true;
let speed = 1;
let carry = 0;
let follow = true;
let selected: number | null = null;
let helm: number | null = null;
/** The ship named for the guns of the ship being flown. */
let helmTarget: number | null = null;
let autoRun = false;
/** Match time at which the result goes up, once the match is over. */
let resultAt: number | null = null;
let resultUp = false;
/** Wall-clock time at which the next match starts by itself. */
let nextAt: number | null = null;
let view: View = { width: 1, height: 1 };
let camera: Camera = { x: 0, y: 0, scale: 1 };
/** The zoom to follow one ship at, which the wheel changes. */
let closeScale = 1.5;
const keys = new Set<string>();
const log: Array<{ time: number; side: number; text: string }> = [];
let logChanged = false;

function begin(seed: number, fleets: FleetSpec[], asBackdrop: boolean): void {
  world = createMatch({ seed, fleets: structuredClone(fleets) });
  fx = new Effects();
  backdrop = asBackdrop;
  carry = 0;
  follow = true;
  selected = null;
  helm = null;
  helmTarget = null;
  resultAt = null;
  resultUp = false;
  nextAt = null;
  log.length = 0;
  logChanged = true;
  camera = wholeArena(world.arena, view);
  if (asBackdrop) {
    speed = 1;
    hud.hidden = true;
    return;
  }
  if (speed === 0) speed = 1;
  overlay.innerHTML = '';
  history.replaceState(null, '', `?seed=${seed}`);
  buildHud();
}

function startMatch(seed?: number): void {
  if (terms.fleets.some((fleet) => fleetProblem(fleet, terms.budget))) return;
  begin(seed ?? (/^\d+$/.test(terms.seed) ? Number(terms.seed) : newSeed()), terms.fleets, false);
}

// --------------------------------------------------------------- shipyard

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function arcName(mount: MountDef): string {
  if (mount.width >= 360) return 'turret';
  const names: Record<number, string> = { 0: 'ahead', 90: 'starboard', [-90]: 'port', 180: 'astern' };
  return names[mount.center] ?? `${mount.center}\u00b0`;
}

/** A hull's weapons in words: "2 x Cannon, ahead". */
function gunList(hull: HullDef): string[] {
  const counts = new Map<string, number>();
  for (const mount of hull.mounts) {
    const weapon = WEAPONS[mount.weapon];
    const label = `${weapon.name}${mount.ammo ? ` (${mount.ammo} shots)` : ''}, ${arcName(mount)}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => (count > 1 ? `${count} \u00d7 ${label}` : label));
}

function showShipyard(): void {
  hud.hidden = true;
  history.replaceState(null, '', location.pathname);
  const problems = terms.fleets.map((fleet) => fleetProblem(fleet, terms.budget));
  const fleets = terms.fleets.map((fleet, side) => {
    const color = sideColor(side);
    const cost = fleetCost(fleet.ships);
    const left = terms.budget - cost;
    const line = fleet.ships
      .map((id, index) => {
        const hull = HULLS[id];
        return `<li>${hullSvg(id, color)}<span class="name">${hull.name}</span><span class="role">${hull.role}</span><span class="cost">${hull.cost}</span><button class="ghost" data-act="remove" data-side="${side}" data-index="${index}" aria-label="Remove this ${hull.name}">&times;</button></li>`;
      })
      .join('');
    return `<section class="fleet" style="--side:${color}">
      <header><h2>${SIDE_NAMES[side]}</h2><span class="points${left < 0 ? ' over' : ''}">${cost} / ${terms.budget} points</span></header>
      <label>Doctrine <select data-doctrine="${side}">
        <option value="random">Random</option>
        ${DOCTRINE_IDS.map((id) => `<option value="${id}"${fleet.doctrine === id ? ' selected' : ''}>${DOCTRINES[id].name}</option>`).join('')}
      </select></label>
      <p class="hint">${fleet.doctrine === 'random' ? 'Drawn when the match starts.' : DOCTRINES[fleet.doctrine].blurb}</p>
      <ol class="line">${line || '<li class="empty">No ships yet.</li>'}</ol>
      <div class="add">${HULL_LIST.map((hull) => `<button data-act="add" data-side="${side}" data-hull="${hull.id}"${hull.cost > left ? ' disabled' : ''} title="${hull.blurb}">+ ${hull.name} <small>${hull.cost}</small></button>`).join('')}</div>
      <div class="tools">
        <button class="ghost" data-act="random" data-side="${side}">Random fleet</button>
        <button class="ghost" data-act="mirror" data-side="${side}">Copy to ${SIDE_NAMES[1 - side]}</button>
        <button class="ghost" data-act="clear" data-side="${side}">Clear</button>
      </div>
      ${problems[side] ? `<p class="problem">${problems[side]}</p>` : ''}
    </section>`;
  });
  const hulls = HULL_LIST.map(
    (hull) => `<article>
      ${hullSvg(hull.id, '#a9bcd8')}
      <h3>${hull.name} <small>${hull.cost} points</small></h3>
      <p class="role">${hull.role}</p>
      <p>${hull.blurb}</p>
      <dl><dt>Hull</dt><dd>${hull.hull}</dd><dt>Shields</dt><dd>${hull.shields}</dd><dt>Speed</dt><dd>${hull.maxSpeed}</dd><dt>Turn</dt><dd>${Math.round((hull.turnRate * 180) / Math.PI)}&deg;/s</dd></dl>
      <ul>${gunList(hull).map((gun) => `<li>${gun}</li>`).join('')}</ul>
    </article>`,
  ).join('');
  const scroll = overlay.querySelector('.yard')?.scrollTop ?? 0;
  overlay.innerHTML = `<div class="yard">
    <h1>Driftline <small>in real time</small></h1>
    <p class="lede">Build two fleets and watch the bots fight it out. Ships fly on thrust and momentum, with a field that lets them bite and turn like aircraft; every shot is a bolt, a beam or a torpedo that has to get there.</p>
    <div class="terms">
      <label>Points each <input type="number" data-terms="budget" min="${BUDGET_MIN}" max="${BUDGET_MAX}" step="10" value="${terms.budget}"></label>
      <label>Seed <input type="text" data-terms="seed" inputmode="numeric" placeholder="new each match" value="${terms.seed}" size="12"></label>
      <button data-act="randomBoth">Random fleets</button>
      <button class="go" data-act="start"${problems.some(Boolean) ? ' disabled' : ''}>Start match</button>
    </div>
    <div class="fleets">${fleets.join('')}</div>
    <h2>Hulls</h2>
    <div class="hulls">${hulls}</div>
  </div>`;
  overlay.querySelector('.yard')!.scrollTop = scroll;
}

const yardOpen = (): boolean => overlay.querySelector('.yard') !== null;

overlay.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!button) return;
  const act = button.dataset.act;
  const side = Number(button.dataset.side);
  const fleet = terms.fleets[side];
  if (act === 'add') fleet.ships.push(button.dataset.hull!);
  else if (act === 'remove') fleet.ships.splice(Number(button.dataset.index), 1);
  else if (act === 'clear') fleet.ships = [];
  else if (act === 'random') fleet.ships = randomFleet(Math.random, terms.budget);
  else if (act === 'mirror') terms.fleets[1 - side].ships = [...fleet.ships];
  else if (act === 'randomBoth') for (const each of terms.fleets) each.ships = randomFleet(Math.random, terms.budget);
  else if (act === 'start') return startMatch();
  else if (act === 'rematch') return startMatch(world?.setup.seed);
  else if (act === 'next') return startMatch(newSeed());
  else if (act === 'yard') return openShipyard();
  else if (act === 'dismiss') return void (overlay.innerHTML = '');
  else return;
  keepTerms();
  showShipyard();
});

overlay.addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement | HTMLSelectElement;
  if (input.dataset.doctrine !== undefined) terms.fleets[Number(input.dataset.doctrine)].doctrine = input.value as Doctrine | 'random';
  else if (input.dataset.terms === 'budget') terms.budget = Math.min(BUDGET_MAX, Math.max(BUDGET_MIN, Math.round(Number(input.value) || BUDGET_DEFAULT)));
  else if (input.dataset.terms === 'seed') terms.seed = input.value.replace(/\D/g, '').slice(0, 9);
  else return;
  keepTerms();
  showShipyard();
});

/** Back to the shipyard, with the match that was on left running behind it. */
function openShipyard(): void {
  backdrop = true;
  if (speed === 0) speed = 1;
  if (helm !== null && world) world.ships[helm].manual = false;
  helm = null;
  selected = null;
  follow = true;
  showShipyard();
}

// -------------------------------------------------------------------- HUD

interface Row {
  ship: Ship;
  row: HTMLElement;
  hull: HTMLElement;
  shields: HTMLElement;
  faults: HTMLElement;
}

let rows: Row[] = [];
let lastCard = -1;

const SPEEDS = [0, 0.5, 1, 2, 4, 8];

function buildHud(): void {
  if (!world) return;
  const match = world;
  const rosters = match.sides
    .map((side, id) => {
      const ships = match.ships.filter((ship) => ship.side === id);
      return `<div class="roster side-${id}" style="--side:${sideColor(id)}">
        <h3>${SIDE_NAMES[id]} <small>${DOCTRINES[side.doctrine].name}</small><span class="left" data-left="${id}"></span></h3>
        ${ships.map((ship) => `<button class="ship" data-ship="${ship.id}"><span class="name">${ship.name}</span><span class="faults"></span><span class="bars"><i class="shields"></i><i class="hull"></i></span></button>`).join('')}
      </div>`;
    })
    .join('');
  hud.innerHTML = `<div class="bar">
      <span class="clock"></span>
      <span class="group">${SPEEDS.map((s) => `<button data-speed="${s}" title="${s === 0 ? 'Pause (Space)' : `${s} times speed`}">${s === 0 ? 'Pause' : `${s}&times;`}</button>`).join('')}</span>
      <span class="group">
        <button data-act="follow" title="Keep the action in view (F)">Follow</button>
        <button data-act="all" title="Show the whole battle space (0)">All</button>
      </span>
      <span class="group">
        <button data-act="rematch" title="Fly this seed again">Rematch</button>
        <button data-act="next" title="The same fleets from a new seed">Next seed</button>
        <button data-act="auto" title="Start the next seed by itself when a match ends">Auto-run</button>
        <button data-act="yard">Shipyard</button>
      </span>
      <span class="seed">seed ${match.setup.seed}</span>
    </div>
    ${rosters}
    <div class="card" hidden></div>
    <ol class="log"></ol>
    <p class="keys"></p>`;
  hud.hidden = false;
  rows = [...hud.querySelectorAll<HTMLElement>('.ship')].map((row) => ({
    ship: match.ships[Number(row.dataset.ship)],
    row,
    hull: row.querySelector<HTMLElement>('.hull')!,
    shields: row.querySelector<HTMLElement>('.shields')!,
    faults: row.querySelector<HTMLElement>('.faults')!,
  }));
  lastCard = -1;
}

hud.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const ship = target.closest<HTMLElement>('[data-ship]');
  if (ship) return select(Number(ship.dataset.ship));
  const button = target.closest<HTMLElement>('button');
  if (!button) return;
  if (button.dataset.speed !== undefined) speed = Number(button.dataset.speed);
  const act = button.dataset.act;
  if (act === 'follow') follow = !follow;
  else if (act === 'all') showAll();
  else if (act === 'rematch') startMatch(world?.setup.seed);
  else if (act === 'next') startMatch(newSeed());
  else if (act === 'auto') autoRun = !autoRun;
  else if (act === 'yard') openShipyard();
  else if (act === 'helm') toggleHelm();
  else if (act === 'deselect') select(null);
  // Keys should go on working after a button is clicked.
  button.blur();
});

function select(id: number | null): void {
  if (helm !== null && id !== helm) return;
  selected = id;
  if (id !== null) follow = true;
}

function showAll(): void {
  if (!world) return;
  follow = false;
  camera = wholeArena(world.arena, view);
}

function toggleHelm(): void {
  if (!world) return;
  if (helm !== null) {
    world.ships[helm].manual = false;
    helm = null;
    helmTarget = null;
    return;
  }
  const ship = selected !== null ? world.ships[selected] : null;
  if (!ship?.alive) return;
  ship.manual = true;
  helm = ship.id;
  helmTarget = null;
  follow = true;
}

const FAULT_NAMES = { engines: 'engines', helm: 'helm', field: 'field', weapons: 'weapon' } as const;

function updateHud(now: number): void {
  if (!world || backdrop) return;
  const match = world;
  hud.querySelector('.clock')!.textContent = `${clock(match.time)} / ${clock(match.setup.timeLimit ?? TIME_LIMIT)}`;
  for (const button of hud.querySelectorAll<HTMLElement>('[data-speed]')) button.classList.toggle('on', Number(button.dataset.speed) === speed);
  hud.querySelector('[data-act="follow"]')!.classList.toggle('on', follow);
  hud.querySelector('[data-act="auto"]')!.classList.toggle('on', autoRun);
  for (const left of hud.querySelectorAll<HTMLElement>('[data-left]')) left.textContent = `${Math.round(strength(match, Number(left.dataset.left)))} pts`;
  for (const { ship, row, hull, shields, faults } of rows) {
    const def = HULLS[ship.hullId];
    row.classList.toggle('lost', !ship.alive);
    row.classList.toggle('picked', ship.id === selected);
    hull.style.width = `${(100 * ship.hull) / def.hull}%`;
    hull.classList.toggle('low', ship.hull < def.hull * 0.5);
    hull.classList.toggle('dire', ship.hull < def.hull * 0.25);
    shields.style.width = `${(100 * ship.shields) / def.shields}%`;
    const text = !ship.alive ? 'lost' : [ship.id === helm ? 'you' : '', ship.strained ? 'strained' : '', ...new Set(ship.faults.map((fault) => FAULT_NAMES[fault]))].filter(Boolean).join(' ');
    if (faults.textContent !== text) faults.textContent = text;
  }

  if (logChanged) {
    logChanged = false;
    hud.querySelector('.log')!.innerHTML = log.map((entry) => `<li style="--side:${sideColor(entry.side)}"><time>${clock(entry.time)}</time> ${entry.text}</li>`).join('');
  }

  const keysLine = hud.querySelector('.keys')!;
  const keysText =
    helm !== null
      ? 'W / S thrust ahead and astern \u00b7 A / D turn \u00b7 hold Shift to drop the field and drift \u00b7 click an enemy to name a target \u00b7 H hands the ship back'
      : 'Space pause \u00b7 1-5 speed \u00b7 F follow \u00b7 0 whole field \u00b7 drag and scroll to look around \u00b7 click a ship to watch it \u00b7 H takes its helm';
  if (keysLine.textContent !== keysText) keysLine.textContent = keysText;

  // The picked ship's card: built when the pick changes, its numbers refreshed a few times a second.
  const card = hud.querySelector<HTMLElement>('.card')!;
  const ship = selected !== null ? match.ships[selected] : null;
  if (!ship) {
    card.hidden = true;
    lastCard = -1;
    return;
  }
  const def = HULLS[ship.hullId];
  if (lastCard !== ship.id) {
    lastCard = ship.id;
    card.hidden = false;
    card.style.setProperty('--side', sideColor(ship.side));
    card.innerHTML = `<header><b>${ship.name}</b><span>${def.role}</span><button data-act="helm"></button><button class="ghost" data-act="deselect" aria-label="Stop watching this ship">&times;</button></header><div class="stats"></div>`;
    card.dataset.at = '0';
  }
  const helmButton = card.querySelector<HTMLElement>('[data-act="helm"]')!;
  const helmText = helm === ship.id ? 'Hand back' : 'Take the helm';
  if (helmButton.textContent !== helmText) helmButton.textContent = helmText;
  helmButton.hidden = !ship.alive;
  if (now - Number(card.dataset.at) < 150) return;
  card.dataset.at = String(now);
  const target = ship.controls.target !== null ? match.ships[ship.controls.target] : null;
  const state = !ship.alive ? 'Lost' : ship.strained ? 'Field collapsed' : ship.fieldUp ? 'Field up' : 'Drifting';
  const guns = def.mounts
    .map((mount, i) => {
      const weapon = WEAPONS[mount.weapon];
      const at = ship.mounts[i];
      const status = at.offline ? 'knocked out' : at.ammo === 0 ? 'empty' : weapon.kind === 'torpedo' ? `${at.ammo} left${at.lock > 0 ? `, lock ${Math.round((100 * at.lock) / (weapon.lockTime ?? 1))}%` : ''}` : '';
      return `<li class="${at.offline || at.ammo === 0 ? 'out' : ''}">${weapon.name}, ${arcName(mount)}${status ? ` <small>${status}</small>` : ''}</li>`;
    })
    .join('');
  card.querySelector('.stats')!.innerHTML = `<dl>
      <dt>Hull</dt><dd>${Math.ceil(ship.hull)} / ${def.hull}</dd>
      <dt>Shields</dt><dd>${Math.round(ship.shields)} / ${def.shields}</dd>
      <dt>Speed</dt><dd>${Math.round(Math.hypot(ship.vx, ship.vy))} of ${def.maxSpeed}</dd>
      <dt>Flight</dt><dd>${state}</dd>
      <dt>Strain</dt><dd><span class="meter"><i style="width:${Math.min(100, ship.strain * 100)}%"></i></span></dd>
      <dt>Target</dt><dd>${target?.alive ? target.name : 'none'}</dd>
      <dt>Dealt</dt><dd>${Math.round(ship.dealt)} damage, ${ship.kills} ${ship.kills === 1 ? 'kill' : 'kills'}</dd>
    </dl><ul>${guns}</ul>`;
}

/** Turn the last tick's events into lines for the log. */
function note(match: World): void {
  for (const event of match.events) {
    let text = '';
    if (event.type === 'destroyed') text = `<b>${match.ships[event.shipId].name}</b> destroyed${event.byId !== null ? ` by ${match.ships[event.byId].name}` : ''}`;
    else if (event.type === 'fault') text = `${match.ships[event.shipId].name}: ${FAULT_NAMES[event.fault]} hit`;
    else if (event.type === 'strained') text = `${match.ships[event.shipId].name} strained its field`;
    else continue;
    log.push({ time: match.time, side: match.ships[event.shipId].side, text });
    if (log.length > 7) log.shift();
    logChanged = true;
  }
}

function showResult(): void {
  if (!world) return;
  const match = world;
  const winner = match.winner;
  const title = winner === 'draw' || winner === null ? 'A draw' : `${SIDE_NAMES[winner]} wins`;
  const color = winner === 'draw' || winner === null ? '#d8e2f2' : sideColor(winner);
  const ships = match.ships
    .map((ship) => `<tr class="${ship.alive ? '' : 'lost'}" style="--side:${sideColor(ship.side)}"><td>${ship.name}</td><td>${ship.alive ? `${Math.round((100 * ship.hull) / HULLS[ship.hullId].hull)}% hull` : 'lost'}</td><td>${Math.round(ship.dealt)}</td><td>${ship.kills}</td></tr>`)
    .join('');
  const sides = match.sides.map((side, id) => `${SIDE_NAMES[id]} (${DOCTRINES[side.doctrine].name}) ${Math.round(strength(match, id))} pts left`).join(' \u00b7 ');
  overlay.innerHTML = `<div class="result">
    <h2 style="color:${color}">${title}</h2>
    <p>${match.time >= (match.setup.timeLimit ?? TIME_LIMIT) ? 'On time' : 'After'} ${clock(match.time)} \u00b7 seed ${match.setup.seed}<br>${sides}</p>
    <table><thead><tr><th>Ship</th><th>Ended</th><th>Damage</th><th>Kills</th></tr></thead><tbody>${ships}</tbody></table>
    <div class="tools">
      <button data-act="next" class="go">Next seed</button>
      <button data-act="rematch">Rematch</button>
      <button data-act="yard">Shipyard</button>
      <button class="ghost" data-act="dismiss">Keep watching</button>
    </div>
    ${autoRun ? '<p class="hint">Auto-run is on: the next seed starts in a few seconds.</p>' : ''}
  </div>`;
}

// ------------------------------------------------------------------ input

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  view = { width: window.innerWidth, height: window.innerHeight };
  canvas.width = Math.round(view.width * ratio);
  canvas.height = Math.round(view.height * ratio);
}
window.addEventListener('resize', resize);
resize();

/** The living ship under a point of the screen, if there is one. */
function shipAt(sx: number, sy: number): Ship | null {
  if (!world) return null;
  const at = toWorld(camera, view, sx, sy);
  let best: Ship | null = null;
  let bestGap = Infinity;
  for (const ship of world.ships) {
    if (!ship.alive) continue;
    const gap = Math.hypot(ship.x - at.x, ship.y - at.y);
    if (gap < Math.max(HULLS[ship.hullId].radius * 1.5, 16 / camera.scale) && gap < bestGap) {
      best = ship;
      bestGap = gap;
    }
  }
  return best;
}

let press: { x: number; y: number; moved: boolean } | null = null;

canvas.addEventListener('pointerdown', (event) => {
  if (backdrop) return;
  press = { x: event.clientX, y: event.clientY, moved: false };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  if (!press || !world) return;
  const dx = event.clientX - press.x;
  const dy = event.clientY - press.y;
  if (!press.moved && Math.hypot(dx, dy) < 5) return;
  press = { x: event.clientX, y: event.clientY, moved: true };
  follow = false;
  camera = settle({ ...camera, x: camera.x - dx / camera.scale, y: camera.y - dy / camera.scale }, world.arena, view);
});

canvas.addEventListener('pointerup', (event) => {
  const was = press;
  press = null;
  if (!was || was.moved || !world) return;
  const ship = shipAt(event.clientX, event.clientY);
  if (helm !== null) {
    // At the helm, a click names a target for the guns.
    if (ship && ship.side !== world.ships[helm].side) helmTarget = ship.id;
    return;
  }
  select(ship?.id ?? null);
});

canvas.addEventListener(
  'wheel',
  (event) => {
    if (!world || backdrop) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
    // Following one ship, the wheel sets how close to follow it. Otherwise it is a free look.
    if (follow && selected !== null) closeScale = settle({ ...camera, scale: closeScale * factor }, world.arena, view).scale;
    else {
      follow = false;
      camera = zoomAt(camera, world.arena, view, factor, event.clientX, event.clientY);
    }
  },
  { passive: false },
);

window.addEventListener('keydown', (event) => {
  if (event.target instanceof Element && event.target.matches('input, select, textarea')) return;
  keys.add(event.code);
  if (!world || backdrop || event.repeat) return;
  const digit = Number(event.key);
  if (event.code === 'Space') {
    speed = speed === 0 ? 1 : 0;
    event.preventDefault();
  } else if (digit >= 1 && digit <= 5 && event.code.startsWith('Digit')) speed = SPEEDS[digit];
  else if (event.key === '0') showAll();
  else if (event.code === 'KeyF') follow = !follow;
  else if (event.code === 'KeyH') toggleHelm();
  else if (event.code === 'Escape') {
    if (helm !== null) toggleHelm();
    else select(null);
  } else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
  else if (event.key === '-') zoomBy(1 / ZOOM_STEP);
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());

function zoomBy(factor: number): void {
  if (!world) return;
  if (follow && selected !== null) closeScale = settle({ ...camera, scale: closeScale * factor }, world.arena, view).scale;
  else {
    follow = false;
    camera = zoomAt(camera, world.arena, view, factor);
  }
}

/** Put the keys on the controls of the ship being flown. */
function steer(match: World): void {
  if (helm === null) return;
  const ship = match.ships[helm];
  if (!ship.alive) {
    helm = null;
    return;
  }
  if (helmTarget !== null && !match.ships[helmTarget].alive) helmTarget = null;
  ship.controls.throttle = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : keys.has('KeyS') || keys.has('ArrowDown') ? -1 : 0;
  ship.controls.turn = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  ship.controls.field = !(keys.has('ShiftLeft') || keys.has('ShiftRight'));
  ship.controls.target = helmTarget;
}

// ------------------------------------------------------------------- loop

/** The most ticks flown in one frame, so a slow frame cannot snowball. */
const MOST_STEPS = 40;
let last = performance.now();

function tick(now: number): void {
  const real = Math.min(0.1, (now - last) / 1000);
  last = now;
  requestAnimationFrame(tick);
  if (!world) return;
  const match = world;

  let flown = 0;
  carry += real * speed;
  for (let steps = 0; carry >= TICK && steps < MOST_STEPS; steps++) {
    steer(match);
    step(match);
    fx.absorb(match);
    if (!backdrop) note(match);
    carry -= TICK;
    flown += TICK;
  }
  if (carry >= TICK) carry = 0;
  fx.update(match, flown);

  // A match that is over plays on for a moment, so the last ship is seen to go.
  if (match.over && resultAt === null) resultAt = match.time + 2.5;
  if (resultAt !== null && match.time >= resultAt && !resultUp) {
    resultUp = true;
    if (backdrop) return begin(newSeed(), match.setup.fleets, true);
    showResult();
    if (autoRun) nextAt = now + 6000;
  }
  if (nextAt !== null && now >= nextAt && !backdrop) {
    if (autoRun) return startMatch(newSeed());
    nextAt = null;
  }

  // Where to look: at the picked ship, at everything still flying, or wherever the viewer left it.
  if (follow) {
    const ship = selected !== null ? match.ships[selected] : null;
    const goal = ship?.alive
      ? settle({ x: ship.x, y: ship.y, scale: closeScale }, match.arena, view)
      : frame(
          match.ships.filter((each) => each.alive),
          match.arena,
          view,
          1.6,
        );
    camera = ease(camera, goal, real);
  }

  draw(ctx, view, window.devicePixelRatio || 1, camera, match, fx, { selected, helm, clock: now / 1000 });
  updateHud(now);
}

// A seed in the address goes straight to that match, with the fleets last used. Otherwise the shipyard.
const asked = new URLSearchParams(location.search).get('seed');
if (asked !== null && /^\d+$/.test(asked) && !terms.fleets.some((fleet) => fleetProblem(fleet, terms.budget))) {
  begin(Number(asked), terms.fleets, false);
} else {
  begin(newSeed(), defaultTerms().fleets, true);
  showShipyard();
}
requestAnimationFrame(tick);

// For poking at a match from the console: `match()` is the world, `advance(10)` flies ten seconds at once.
Object.assign(window, {
  match: () => world,
  yardOpen,
  advance: (seconds: number) => {
    for (let n = Math.round(seconds / TICK); n > 0 && world; n--) {
      steer(world);
      step(world);
      fx.absorb(world);
      fx.update(world, TICK);
      note(world);
    }
  },
});
