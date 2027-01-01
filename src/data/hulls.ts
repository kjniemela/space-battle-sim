// Weapons and hulls. Everything here is data - swap names, numbers, mounts
// and silhouettes freely without touching the simulation.
//
// The content is generic on purpose: six plain classes open to every side.
// Distances are in the turn-based game's millimetres, speeds in those a second.

import type { HullDef, MountDef, WeaponDef } from '../sim/types.ts';

const weapons: WeaponDef[] = [
  { id: 'light-cannon', name: 'Light cannon', kind: 'cannon', damage: 4, cooldown: 0.45, range: 420, speed: 520, spread: 0.045, vsShields: 1, vsHull: 1 },
  { id: 'cannon', name: 'Cannon', kind: 'cannon', damage: 6, cooldown: 0.9, range: 520, speed: 460, spread: 0.04, vsShields: 1, vsHull: 1 },
  { id: 'heavy-cannon', name: 'Heavy cannon', kind: 'cannon', damage: 14, cooldown: 2, range: 640, speed: 400, spread: 0.03, vsShields: 1, vsHull: 1 },
  // Quick, short and weak: it is there for torpedoes, and bothers scouts.
  { id: 'flak', name: 'Flak gun', kind: 'cannon', damage: 2, cooldown: 0.25, range: 300, speed: 560, spread: 0.04, vsShields: 1, vsHull: 1 },
  // Cannot be dodged, so its arc is narrow. Strips shields and scorches hulls.
  { id: 'lance', name: 'Lance', kind: 'beam', damage: 12, cooldown: 2.2, range: 480, speed: 0, spread: 0, vsShields: 1.5, vsHull: 0.7 },
  { id: 'torpedo', name: 'Torpedo', kind: 'torpedo', damage: 130, cooldown: 6, range: 700, speed: 300, spread: 0, vsShields: 1, vsHull: 1, lockTime: 2.5, turnRate: 1.6, blast: 45, fuel: 8 },
];

export const WEAPONS: Record<string, WeaponDef> = Object.fromEntries(weapons.map((w) => [w.id, w]));

const fore = (weapon: string, x: number, width = 90): MountDef => ({ weapon, at: { x, y: 0.7 }, center: 0, width });
const port = (weapon: string, y: number, width = 100): MountDef => ({ weapon, at: { x: -0.55, y }, center: -90, width });
const starboard = (weapon: string, y: number, width = 100): MountDef => ({ weapon, at: { x: 0.55, y }, center: 90, width });
const turret = (weapon: string, y: number): MountDef => ({ weapon, at: { x: 0, y }, center: 0, width: 360 });
const flak = (y: number): MountDef => ({ ...turret('flak', y), pointDefense: true });
const tube = (ammo: number): MountDef => ({ weapon: 'torpedo', at: { x: 0, y: 0.9 }, center: 0, width: 50, ammo });

export const HULL_LIST: HullDef[] = [
  {
    id: 'scout',
    name: 'Scout',
    role: 'Fast attack craft',
    blurb: 'Quick and fragile. Makes passes, and drops its field to fire on the way out.',
    cost: 12,
    radius: 14,
    mass: 1,
    hull: 120,
    shields: 80,
    shieldRegen: 6,
    thrust: 140,
    maxSpeed: 230,
    turnRate: 2.4,
    grip: 4,
    mounts: [fore('light-cannon', 0, 50)],
    style: 'striker',
    fightRange: 330,
    fightAngle: 0,
    silhouette: '0,-1 .35,.1 .8,.8 .25,.55 0,.75 -.25,.55 -.8,.8 -.35,.1',
  },
  {
    id: 'corvette',
    name: 'Corvette',
    role: 'Escort',
    blurb: 'Twin light cannons and a flak gun for torpedoes. Fast enough to keep up with scouts.',
    cost: 18,
    radius: 17,
    mass: 1.6,
    hull: 180,
    shields: 120,
    shieldRegen: 7,
    thrust: 110,
    maxSpeed: 190,
    turnRate: 2,
    grip: 3.5,
    mounts: [fore('light-cannon', -0.3, 60), fore('light-cannon', 0.3, 60), flak(0)],
    style: 'striker',
    fightRange: 330,
    fightAngle: 0,
    silhouette: '0,-1 .3,-.5 .4,.1 .85,.45 .85,.8 .3,.7 0,.9 -.3,.7 -.85,.8 -.85,.45 -.4,.1 -.3,-.5',
  },
  {
    id: 'frigate',
    name: 'Frigate',
    role: 'Line ship',
    blurb: 'The all-rounder: two cannons ahead and a torpedo tube with four shots.',
    cost: 26,
    radius: 22,
    mass: 3,
    hull: 280,
    shields: 200,
    shieldRegen: 8,
    thrust: 85,
    maxSpeed: 160,
    turnRate: 1.5,
    grip: 3,
    mounts: [fore('cannon', -0.35), fore('cannon', 0.35), tube(4)],
    style: 'circler',
    fightRange: 360,
    fightAngle: 30,
    silhouette: '0,-1 .28,-.7 .35,-.1 .7,.2 .7,.75 .35,.9 -.35,.9 -.7,.75 -.7,.2 -.35,-.1 -.28,-.7',
  },
  {
    id: 'destroyer',
    name: 'Destroyer',
    role: 'Lance ship',
    blurb: 'Built around a lance that cannot be dodged and strips shields, if the nose can be held on target.',
    cost: 34,
    radius: 25,
    mass: 4,
    hull: 320,
    shields: 240,
    shieldRegen: 9,
    thrust: 75,
    maxSpeed: 150,
    turnRate: 1.3,
    grip: 3,
    mounts: [{ weapon: 'lance', at: { x: 0, y: 0.95 }, center: 0, width: 24 }, fore('light-cannon', -0.4), fore('light-cannon', 0.4), flak(0.2)],
    style: 'circler',
    fightRange: 340,
    fightAngle: 6,
    silhouette: '0,-1 .12,-.95 .2,-.3 .55,0 .6,.7 .3,.95 -.3,.95 -.6,.7 -.55,0 -.2,-.3 -.12,-.95',
  },
  {
    id: 'cruiser',
    name: 'Cruiser',
    role: 'Heavy line ship',
    blurb: 'Guns ahead and on both sides, six torpedoes and flak. Slow to turn.',
    cost: 44,
    radius: 31,
    mass: 7,
    hull: 520,
    shields: 360,
    shieldRegen: 10,
    thrust: 60,
    maxSpeed: 125,
    turnRate: 1,
    grip: 2.5,
    mounts: [fore('cannon', -0.3), fore('cannon', 0.3), port('cannon', 0), starboard('cannon', 0), tube(6), flak(-0.3)],
    style: 'circler',
    fightRange: 400,
    fightAngle: 45,
    silhouette: '0,-1 .3,-.8 .45,-.3 .45,.3 .75,.5 .75,.9 .3,.8 0,.95 -.3,.8 -.75,.9 -.75,.5 -.45,.3 -.45,-.3 -.3,-.8',
  },
  {
    id: 'battleship',
    name: 'Battleship',
    role: 'Broadside ship',
    blurb: 'Heavy cannons along both flanks, a turret and flak. Wants its enemy abeam, and takes an age to get there.',
    cost: 60,
    radius: 40,
    mass: 12,
    hull: 700,
    shields: 400,
    shieldRegen: 12,
    thrust: 45,
    maxSpeed: 100,
    turnRate: 0.7,
    grip: 2,
    mounts: [
      port('heavy-cannon', 0.35),
      port('heavy-cannon', -0.35),
      starboard('heavy-cannon', 0.35),
      starboard('heavy-cannon', -0.35),
      fore('heavy-cannon', 0, 60),
      turret('cannon', 0.3),
      flak(-0.5),
    ],
    style: 'circler',
    fightRange: 460,
    fightAngle: 90,
    silhouette: '0,-1 .35,-.85 .5,-.4 .6,.1 .6,.7 .4,.95 -.4,.95 -.6,.7 -.6,.1 -.5,-.4 -.35,-.85',
  },
];

export const HULLS: Record<string, HullDef> = Object.fromEntries(HULL_LIST.map((h) => [h.id, h]));
