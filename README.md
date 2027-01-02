# Five Floors Down

A roguelike in the browser that plays by the rules of Dungeons & Dragons (2024 rules, as in the System Reference
Document 5.2.1). Go down alone, or lead a party of up to four, through five generated floors to the ogres at the bottom.
Death is final.

Or take them to the Olde Island Fortress, a ruin with two big levels that are always laid out the same, adapted from the
adventure *Morgansfort* for the Basic Fantasy Role-Playing Game. Clear the tomb at the end of the lower level to win.

Choose from six ready-made characters or create your own. You explore freely; once monsters notice you, everyone
rolls Initiative and takes full D&D turns, with movement, an action, a Bonus Action and reactions. Killing monsters
earns XP, up to level 3. A bigger party meets more and tougher monsters, and finds more treasure.

## Playing

- Click the map to walk, or use the arrow keys, the number pad, or `h` `j` `k` `l` `y` `u` `b` `n`.
- `x` explores until something turns up, or as far as a monster blocking the only way on; `r` takes a Short Rest, `>` goes to the stairs and then down them.
- In a fight, `1`–`9` choose an action, `t` changes target, `Space` ends the turn.
- Monsters that haven't noticed you can be ambushed, or avoided.
- In the Fortress, `s` searches for secret doors, traps and hidden things, and `<` goes back up stairs. Locks take a key,
  a Rogue or a Criminal, or force.
- With a party, you play everyone, unless you tick “Computer” beside a name: then the computer fights for them. Change it
  whenever you like, even in the middle of their turn (`c`). You still choose what they do between fights. Outside combat one of them leads and acts, and the others follow; click someone, or
  press `p`, to change who. In a fight the same picks who gets your healing and other help.

The game in progress is kept in the browser until it ends.

## Running it

    git submodule update --init
    npm install
    npm run dev
    npm test
    npm run build

`src/engine` holds the rules and knows nothing of the screen: `fight.ts` is combat, on the map in `grid.ts`, and `game.ts`
adds the dungeon around it. `adventures.ts` lists the places to go: `floor.ts` digs the five floors, and
`src/adventures/fortress` holds the Fortress, under its own license. `src/app` holds the state, and `src/components` draws it.
`src/engine/companion.ts` fights for the heroes the computer plays, and `src/engine/bot.ts` plays whole games by itself,
for the tests.

The sound effects come from the [Hero Combat Applet](https://github.com/GeorgeRuban/HeroCombatApplet), whose repository is
in `hero-combat-applet` at a fixed version; `src/app/sound.ts` picks which to play. To take up a newer version, run
`git submodule update --remote` and commit the result.

The duel app, [D20 Combat](https://github.com/GeorgeRuban/DnDCombatApplet), uses `src/engine/build.ts`,
`src/engine/fight.ts` and what they need, `src/app/builds.ts` and `src/components/Creator.tsx`, at a fixed version of this
repository, so none of those may depend on `game.ts` or `floor.ts`. Both keep characters
in the same place, so a character made in one is there in the other. Anything new that a character can have should reach
the duel app no later than this one, or the duel app will drop characters that have it.

## Where it departs from the rules

- When nobody is left standing, the game is over; for a lone hero, 0 Hit Points means death. Otherwise the fallen make
  Death Saving Throws, monsters leave them alone, and any still alive come round with 1 Hit Point after the fight.
- Spellcasters get back one level 1 spell slot on a Short Rest.
- XP is split evenly among the living. Gold and potions are shared, and armor and weapons go to whoever gains most.
- Each floor allows three Short Rests, and going down a floor counts as a Long Rest. From a way out of
  the Fortress, a party can go back to Morgansfort for a Long Rest and potions as often as it likes. The fort takes a tenth of
  the gold found since the last visit, and 1 time in 6 a group of monsters has left its room for the way in by then.
- Going back down stairs you have used before gives no rest.
- Perception isn't chosen as a skill: Elves, Barbarians, Fighters and Rogues are taken to have it. In the same way Rogues
  and Criminals can pick locks, and Soldiers have Athletics. A search or a try at a lock takes 10 minutes, and 1 time in 18
  a group of monsters comes by. Each failed try at forcing a lock makes it 5 easier.
- A pit opens under anyone who walks onto it, whatever they weigh. In a fight, those who fall in climb straight out, hurt and
  Prone, and nobody can cross the hole except by flying, or as a wolf. Afterwards the party wedges the trapdoor shut.
- Someone who falls to 0 Hit Points from a trap outside a fight comes round with 1, if there's a friend to help.
- The dungeon is lit and everyone sees 60 feet. Large creatures take up one square.
- Hiding isn't an action: everyone rolls Stealth when the party first sees monsters, and the lowest counts.
- Your area spells don't hurt you, but they do hurt companions. A burst is centered on a target; a cone or a cube is turned
  to catch the target, then as few companions as it can, then as many enemies.
  All of a spell's missiles or rays go at one target.
- Spells that need Concentration end with the fight, and thrown weapons are gathered after it.
- Aid and Bless go to whoever you pick and then whoever is nearest, and Divine Spark can heal the Cleric who uses it.
- Resistance is offered only against damage that enemies in sight can do.
- Subclasses are fixed: Champion, Thief, Life Domain, Evoker, Berserker and Oath of Devotion. Some of their features have no use here and are left out.
- A Rage that would run out is kept up with a Bonus Action by itself, if there's one left. Lay on Hands always heals as much
  as it can, and doesn't cure poison.
- A smite follows straight after the hit, before moving or doing anything else.
- Hit Points at levels 2 and 3 use the average, not a roll.

## Credits

This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC,
available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0
International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

The Orc is based on the one in the System Reference Document 5.1, with one more Hit Die to match what the 2024 rules did for
its kin. This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC and
available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons
Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.

The Olde Island Fortress is adapted from *Morgansfort: The Western Lands Campaign*, copyright © 2006-2014, 2017-2023 Chris
Gonnerman and Contributors, from [basicfantasy.org](https://www.basicfantasy.org), under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Everything in `src/adventures/fortress` is under that
license too; see [its note](src/adventures/fortress/LICENSE.md) for what was changed.

Icons made by Lorc, Delapouite and Caro Asercion, from [game-icons.net](https://game-icons.net), licensed under
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Their backgrounds were removed.

Floors are dug by [rot.js](https://github.com/ondras/rot.js) (BSD 3-Clause).
