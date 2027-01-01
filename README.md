# Driftline in real time (working title)

The fleet skirmish game from `../attack-wing`, played in real time instead of in
rounds. Nothing is rolled: ships fly on thrust and momentum, and every shot is a
bolt, a beam or a torpedo that has to cross the space between and arrive.

This is a first playable draft. Two fleets are built from six generic hull
classes and fought by bots while you watch. There are no factions, captains or
upgrade cards yet.

## Run it

Needs Node 23.6 or newer (the tools run TypeScript directly).

```
npm install
npm run dev      # http://localhost:5183
npm test         # simulation tests
npm run match    # fly bot matches without a screen and print how they went
npm run build    # type-check and build to dist/
```

The port is 5183 so that it can run beside the turn-based game on 5173.

Add `?seed=123` to the address to go straight to that match with the fleets last
used. The same seed and fleets always play out the same way.

## What carried over, and how

| In the turn-based game | Here |
| --- | --- |
| A dial of maneuvers: straights, banks, hard turns | A throttle and a helm, flown continuously |
| Hard maneuvers strain the ship | Hauling a ship round harder than its field can bear strains it |
| Come about | Drop the field, swing the nose round, burn the other way, raise the field |
| Attack dice, more of them up close | Bolts that take time to arrive and wander a little, so range and a target's speed decide what hits |
| Agility dice and evading | Not being where the shot was sent |
| Firing arcs, broadsides at reduced strength | The same arcs, in degrees, on each gun |
| Shields soak damage before the hull | The same, and shields recharge after four seconds without a hit |
| Critical hits leave lasting faults | Hull damage may break engines, helm, field or a weapon |
| Locks and weapon cards with few shots | A torpedo tube needs its target held in arc for a lock, and carries four or six |
| Asteroids obstruct shots and hurt ships | Rocks stop bolts, beams and torpedoes, and ships bounce off them |
| A points budget per fleet | The same: 100 each unless changed, 50 to 500 |
| Seeded, replayable matches | The same |
| Leaving the mat destroys a ship | The edge pushes back instead |
| Captains and skill, upgrade cards, factions, eras, actions | Not yet |

## Flight

Ships obey Newton: thrust adds to a velocity that otherwise carries on. On top
of that, each ship projects a field that gives it something to bite on, as a
hull has in air.

- **Field up**, the ship's course is pulled round to where its nose points, so
  it banks and carves like an aircraft. It meets drag, which is what gives each
  hull a top speed and what slows a ship that cuts its engines. The helm answers
  better the faster the ship goes.
- **Field down**, the ship drifts: it keeps the velocity it had, whatever its
  nose does. That lets it point its guns anywhere, at the price of going in a
  straight line that is easy to lead.
- **Strain** builds when the field is made to haul the ship round harder than
  it was built for, which in practice means raising it while sliding sideways
  at speed. A scout shrugs that off. A cruiser feels it. A battleship's field
  collapses the first time, and stays down until the strain has eased.

The trail behind each ship shows the difference: a curve for a ship carving, a
straight line for one drifting while its nose swings.

The constants are at the top of `src/sim/world.ts`.

## Weapons

Each hull has mounts, each with a weapon and an arc. Gunners fire by themselves
at the ship their pilot has named if it bears, or else at the nearest that does.

- **Cannons** fire bolts. A bolt starts with the firing ship's own velocity, so
  gunners lead by how the target moves relative to them. A target that turns
  after the shot is not where the bolt goes.
- **The lance** is a beam: it arrives at once and cannot be dodged, through a
  narrow arc. It does half as much again to shields and less to hulls, and
  fades with distance.
- **Torpedoes** need a lock: two and a half seconds with the target inside the
  tube's arc. They home, but turn wide, so a quick ship can get inside them.
  The blast catches everything near it, friend or foe.
- **Flak guns** shoot at incoming torpedoes first, and at ships when there are
  none.

Ramming is real: both ships are hurt by how fast they met, the lighter one more.

## Hulls

Six generic classes, 12 to 60 points, in `src/data/hulls.ts`: Scout, Corvette,
Frigate, Destroyer, Cruiser and Battleship. The shipyard lists each with its
numbers and guns, built from that file, so a new hull appears by itself.

The numbers are a first pass. Over 300 bot matches with random fleets, fleets
holding each hull won between 40% and 60% of the time, and a match at 100 points
lasted about a minute. `npm run match -- 300` prints the same table.

## Watching a match

The shipyard sets the points, the seed and both fleets, each with a doctrine for
its bots. Then:

- **Space** pauses. **1** to **5** set the speed: half, 1, 2, 4 and 8 times.
- **F** follows the action, **0** shows the whole battle space. Drag to move,
  scroll to zoom.
- Click a ship, on the field or in a roster, to follow it and see its arcs, its
  target and what it has left. **Esc** lets it go.
- **Auto-run** starts the next seed by itself when a match ends.
- A match nobody has won after six minutes goes to whoever has more left.

### Taking the helm (experimental)

Select a ship and press **H** to fly it yourself: **W** and **S** for thrust
ahead and astern, **A** and **D** to turn, hold **Shift** to drop the field, and
click an enemy to name a target for the guns. **H** hands it back to its bot.

This is a first taste of one of three ways of playing that are meant to be
tried: watching (built), flying one ship (this), and commanding a fleet by
orders (not built).

## Bots

`src/sim/bots.ts`. A bot answers with the same four levers a person has, and the
simulation fires the guns for both.

- **Strikers** (Scout, Corvette) make passes: in at full throttle, break away
  close, and on the way out drop the field, swing round and fire while drifting.
- **Circlers** (the rest) close to their fighting range and hold the target at
  an angle off the nose: a little for a ship with guns ahead, ninety degrees
  for the Battleship.

A side's doctrine decides who its ships go for and how they come in: **Line**
(whatever is nearest), **Wolfpack** (everyone on one ship at a time), **Hunter**
(the dearest enemy first), **Pincer** (round both flanks) and **Skirmish** (from
further off).

## Layout

```
src/sim/      the simulation: no screen, no wall clock, no Math.random
  world.ts    createMatch and step: flight, collisions, gunnery, damage, result
  bots.ts     what flies a ship when nobody is at its helm
  fleet.ts    budgets, doctrines, random fleets
  types.ts    everything a match keeps, as plain data
src/data/     weapons and hulls
src/ui/       the shipyard, the canvas, the camera and the HUD
tools/        match.ts, the headless runner
tests/        vitest
```

The simulation moves in fixed ticks of a sixtieth of a second, and every random
number comes from the match's seed. A match is plain data, and ships are flown
only through `Ship.controls`. That is what online play will need: two machines
given the same seed and the same controls on the same ticks stay in step. One
caution for then: the arithmetic uses `Math.sin` and friends, which browsers are
not bound to round alike, so matches between different browsers would want
checking (`checksum` in `world.ts` is there for it).

## Not built yet

- Captains, upgrade cards, factions, eras and named ships from the turn-based game.
- Actions: evade, focus, scan and cloak have no real-time form yet.
- Commanding a fleet by orders, and online play.
- More than two sides. The simulation deploys any number in a ring; the shipyard offers two.
- Sound.
