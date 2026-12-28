# Five Floors Down

A roguelike in the browser that plays by the rules of Dungeons & Dragons (2024 rules, as in the System Reference
Document 5.2.1). You go down alone through five generated floors to kill an ogre. Death is final.

Choose one of four ready-made characters or create your own. You explore freely; once monsters notice you, everyone
rolls Initiative and takes full D&D turns, with movement, an action, a Bonus Action and reactions. Killing monsters
earns XP, up to level 3.

## Playing

- Click the map to walk, or use the arrow keys, the number pad, or `h` `j` `k` `l` `y` `u` `b` `n`.
- `x` explores until something turns up, `r` takes a Short Rest, `>` goes to the stairs and then down them.
- In a fight, `1`–`9` choose an action, `t` changes target, `Space` ends the turn.
- Monsters that haven't noticed you can be ambushed, or avoided.

The game in progress is kept in the browser until your hero dies.

## Running it

    npm install
    npm run dev
    npm test
    npm run build

`src/engine` holds the rules and knows nothing of the screen; `src/app` holds the state, and `src/components` draws it.
`src/engine/bot.ts` plays by itself, for the tests.

## Where it departs from the rules

- Characters fight alone, so 0 Hit Points means death, with no death saving throws. Spellcasters get back one level 1
  spell slot on a Short Rest.
- Each floor allows three Short Rests, and going down a floor counts as a Long Rest.
- The dungeon is lit and everyone sees 60 feet. Large creatures take up one square.
- Hiding isn't an action: Stealth is rolled when you first see monsters.
- Your area spells don't hurt you, and all of a spell's missiles or rays go at one target.
- Spells that need Concentration end with the fight, and thrown weapons are gathered after it.
- Subclasses are fixed: Champion, Thief, Life Domain and Evoker. Some of their features have no use here and are left out.
- Hit Points at levels 2 and 3 use the average, not a roll.

## Credits

This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC,
available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0
International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

Floors are dug by [rot.js](https://github.com/ondras/rot.js) (BSD 3-Clause).
