// Everything the simulation keeps. It is all plain data, so a match can be
// copied, checksummed or sent over a wire as it stands.

import type { Vec } from './vec.ts';

/** A side in a match. Ships on one side are friendly to each other. */
export type SideId = number;

// ---------------------------------------------------------------- content

export type WeaponKind = 'cannon' | 'beam' | 'torpedo';

export interface WeaponDef {
  id: string;
  name: string;
  kind: WeaponKind;
  /** Per bolt, per beam pulse or per torpedo. */
  damage: number;
  /** Seconds between shots. */
  cooldown: number;
  /** How far a bolt flies or a beam reaches. For a torpedo, how far off it can lock. */
  range: number;
  /** Muzzle speed of a bolt, or a torpedo's top speed. Beams arrive at once. */
  speed: number;
  /** The gun's aim wanders by up to this many radians either way. */
  spread: number;
  /** Damage is multiplied by these against shields and against the hull. */
  vsShields: number;
  vsHull: number;
  /** Torpedoes: seconds the target must be held in arc before launch. */
  lockTime?: number;
  /** Torpedoes: how fast it can turn, in radians a second. */
  turnRate?: number;
  /** Torpedoes: every other ship this close to the blast takes part of it, friend or foe. */
  blast?: number;
  /** Torpedoes: seconds of fuel. */
  fuel?: number;
}

/** A weapon fitted to a hull. */
export interface MountDef {
  weapon: string;
  /** Where on the hull, in hull radii: x to starboard, y ahead. */
  at: Vec;
  /** Its firing arc in degrees: 0 = dead ahead, 90 = starboard. A width of 360 is a turret. */
  center: number;
  width: number;
  /** Shots carried, for weapons that run dry. */
  ammo?: number;
  /** Shoots at incoming torpedoes before anything else. */
  pointDefense?: boolean;
}

/** How a bot flies a hull: fast passes, or circling with the target held at an angle off the nose. */
export type FlyingStyle = 'striker' | 'circler';

export interface HullDef {
  id: string;
  name: string;
  role: string;
  blurb: string;
  cost: number;
  /** Ships are round as far as collisions and hits go. */
  radius: number;
  mass: number;
  hull: number;
  shields: number;
  /** Shield points a second, once the ship has gone `SHIELD_DELAY` without being hit. */
  shieldRegen: number;
  /** Acceleration at full throttle. */
  thrust: number;
  /** Where drag meets thrust with the field up. */
  maxSpeed: number;
  /** Radians a second. */
  turnRate: number;
  /** How hard the field pulls the ship's course round to its heading, per second. */
  grip: number;
  mounts: MountDef[];
  style: FlyingStyle;
  /** The range a bot likes to fight at. */
  fightRange: number;
  /** Degrees off the nose at which a bot holds its target once in range: 90 for a broadside ship. */
  fightAngle: number;
  /** Outline, nose at 0,-1, as in the turn-based game. */
  silhouette: string;
}

// ------------------------------------------------------------------ match

/** How a side's bots choose who to shoot and how to come in. */
export type Doctrine = 'line' | 'wolfpack' | 'hunter' | 'pincer' | 'skirmish';

export interface FleetSpec {
  /** Left as 'random', one is drawn from the match's seed. */
  doctrine: Doctrine | 'random';
  /** Hull ids, in line order. */
  ships: string[];
}

export interface MatchSetup {
  seed: number;
  /** One fleet per side. */
  fleets: FleetSpec[];
  /** Seconds before the match is called for whoever has more left. */
  timeLimit?: number;
}

/** What a pilot asks of a ship each tick. Bots and people fly through the same four levers. */
export interface Controls {
  /** -1 (full astern) to 1. */
  throttle: number;
  /** -1 (hard to port) to 1. */
  turn: number;
  /** Keep the field up. Down, the ship drifts. */
  field: boolean;
  /** The ship its gunners should prefer, by id. */
  target: number | null;
}

export type FaultId = 'engines' | 'helm' | 'field' | 'weapons';

export interface MountState {
  /** Seconds until it can fire again. */
  cooldown: number;
  ammo: number | null;
  /** Torpedoes: seconds of lock so far, and on whom. */
  lock: number;
  lockOn: number | null;
  /** Knocked out by a weapons fault. */
  offline: boolean;
}

/** A bot's own notes on what it is doing. */
export interface BotState {
  targetId: number | null;
  /** Seconds until it looks for a better target. */
  retarget: number;
  mode: 'attack' | 'extend' | 'drift' | 'recover';
  /** Seconds left in the mode, for those that run out. */
  timer: number;
  /** Which way round it circles: 1 keeps the target to starboard. */
  orbit: 1 | -1;
  /** The heading it breaks away on after a pass. */
  course: number;
  /** Seconds the target has been in range but outside every arc. */
  offArc: number;
  /** Seconds before it may drop its field again for a shot. */
  driftCooldown: number;
  /** In a pincer, the point it makes for first. */
  waypoint: Vec | null;
}

export interface Ship {
  /** Its index in `World.ships`. */
  id: number;
  name: string;
  side: SideId;
  hullId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  /** Radians a second, clockwise. */
  spin: number;
  hull: number;
  shields: number;
  /** Seconds since it last took damage. */
  sinceHit: number;
  /** Builds when the field is made to haul the ship round too hard. At 1 the field collapses. */
  strain: number;
  /** The field has collapsed and will not come up until the strain has eased. */
  strained: boolean;
  /** Whether the field is up this tick. */
  fieldUp: boolean;
  controls: Controls;
  mounts: MountState[];
  faults: FaultId[];
  alive: boolean;
  /** Flown by a person: the bot leaves its controls alone. */
  manual: boolean;
  bot: BotState;
  /** Damage dealt and ships destroyed, for the tally. */
  dealt: number;
  kills: number;
}

export interface Bolt {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Seconds left. */
  life: number;
  weapon: string;
  side: SideId;
  owner: number;
}

export interface Torpedo {
  id: number;
  x: number;
  y: number;
  heading: number;
  speed: number;
  /** Seconds of fuel left. */
  life: number;
  weapon: string;
  side: SideId;
  owner: number;
  targetId: number | null;
}

export interface Asteroid {
  x: number;
  y: number;
  r: number;
  /** Its outline: the radius at evenly spaced angles, as shares of `r`. */
  shape: number[];
}

export interface SideState {
  doctrine: Doctrine;
  /** The enemy ship a wolfpack or a hunter has agreed on. */
  focus: number | null;
}

/** Things that happened in the last tick, for whoever is drawing or keeping a log. They do not feed back into the simulation. */
export type SimEvent =
  | { type: 'fire'; x: number; y: number; side: SideId; weapon: string }
  | { type: 'beam'; x1: number; y1: number; x2: number; y2: number; side: SideId }
  | { type: 'hit'; x: number; y: number; shipId: number; shield: boolean; amount: number }
  | { type: 'blast'; x: number; y: number; size: number }
  | { type: 'fault'; shipId: number; fault: FaultId }
  | { type: 'strained'; shipId: number }
  | { type: 'destroyed'; shipId: number; byId: number | null };

export interface World {
  setup: MatchSetup;
  tick: number;
  /** Seconds flown. */
  time: number;
  /** The random stream's state. Everything random in a match comes from here. */
  rng: number;
  arena: { width: number; height: number };
  asteroids: Asteroid[];
  sides: SideState[];
  ships: Ship[];
  bolts: Bolt[];
  torpedoes: Torpedo[];
  nextTorpedoId: number;
  events: SimEvent[];
  over: boolean;
  winner: SideId | 'draw' | null;
}
