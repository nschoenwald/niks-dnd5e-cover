# Nik's DnD5e Cover

Works out cover for D&D 5e attacks and Dexterity saving throws: walls, creatures and Cover Obstacle regions between attacker and target give Half, Three-Quarters or Total Cover, following the DMG 2024. The bonus goes into the roll, the roll dialog shows it, and the target gets the matching cover condition. Hovering a token shows its cover and distance.

A rewrite of [Simple Cover 5e](https://github.com/Kapuzenjoe/simplecover5e) 2.3.1 by Peterlankton, with its bugs fixed, a faster cover engine, and its settings in the Tweaks dashboard. It replaces Simple Cover 5e and takes over its settings, Cover Obstacle regions and cover effects (see [Moving from Simple Cover 5e](#moving-from-simple-cover-5e)).

Requires **Nik's Foundry Tweaks** (14.32.0 or later). The settings are in the Tweaks dashboard (Configure Settings → Nik's Foundry Tweaks), on the **Cover** tab.

## Installation

This module isn't in Foundry's package browser. To install it, open **Add-on Modules** on Foundry's setup screen, click **Install Module**, paste this URL into **Manifest URL** and click **Install**:

```
https://github.com/nschoenwald/niks-dnd5e-cover/releases/latest/download/module.json
```

## Cover Automation

When you roll an attack against your targets, or a creature rolls a Dexterity saving throw, the module works out cover:

- **Attacks.** Each target gets its own result. Its AC in the chat card includes the cover bonus (+2 Half, +5 Three-Quarters); with one target, the roll's target AC does too. Changing the attack mode in the roll dialog works cover out again.
- **Saving throws.** Cover is measured from the caster, or for a placed area (cone, line, sphere…) from its point of origin when **No Cover from Areas of Effect** lets areas use cover. Areas that target a space, walls, rings and areas not placed on the scene get no cover from the scene, only cover set by hand or by effects. Total Cover stops a Dexterity saving throw with a notice.
- **Roll dialog.** A **Cover** note per target shows the result, with a row of buttons (None, Half, Three Quarters, Total) to change it for this roll (**Cover Notes in Roll Dialogs**: off, only when there is cover, or always). When a feat, item or effect changed the cover, the note says so ("Half Cover on the scene, changed by Spell Sniper"), also when it took the cover away.
- **Cover Change Indicators.** The GM sees a warning icon on the chat card when a roller changed the cover in the dialog.
- **Cover conditions.** When the roll is made, the target gets dnd5e's Half, Three-Quarters or Total Cover condition; a cancelled roll sets none. Cover conditions set by hand count like other cover and are left alone, and so do effects that change the cover bonus of the Armor Class (+2 to +4 is Half, +5 and more Three-Quarters Cover). Players' rolls ask the GM to set it, so a GM has to be connected; a player can only change the cover of creatures they own or target. **Silent Cover Conditions** (on by default) keeps these changes from showing scrolling text such as "+(Half Cover)" over the token; cover conditions set by hand still show it.
- **Clearing.** The conditions the module set are removed from every token of the scene when the combat turn changes, the encounter ends, or a token moves. The **Remove Cover Effects** button in the Token controls removes all cover conditions of the scene on demand, also those set by hand (GM).
- **Other Dexterity saves**, e.g. from the character sheet, have no known source: they ignore cover left from an earlier roll, but include cover set by hand or by other effects.
- **Only in Combat** limits all of this to running encounters. **No Cover from Areas of Effect** skips cover for all areas (default), only for areas cast at range, or for none.

With **Cover Automation** off (Simple Cover's Library Mode), nothing happens on rolls; other modules and macros can still ask for cover through the [API](#for-other-modules). When midi-qol calculates cover with another module (its Cover Calculation set to anything but None or dnd5e status), the automation steps aside on its own.

## Cover from Creatures

Other creatures block Cover Lines as 3D bodies with their token shape. Hidden, defeated and ethereal creatures, creatures with 0 max HP and tokens without an actor don't. A mount doesn't block its own rider's lines (with Nik's Rideable or Rideable).

- **Cover from Creatures**: the most cover a creature can give (default Half Cover, as in the DMG 2024; Simple Cover 5e used Three-Quarters Cover).
- **Allies Don't Give Cover**: creatures of the attacker's disposition don't block.
- **Height of Prone Creatures**: prone creatures count as one size smaller, or as half their height.

## Walls

Walls that block movement give cover (**Walls That Give Cover**: or walls that block sight). Total Cover from walls only counts when no part of the target can be seen from the attacker's vision origin; otherwise it becomes Three-Quarters Cover. Scene levels, surfaces and Wall Height bounds are respected.

**Cover per wall.** The wall configuration has a **Cover** choice under Restrictions: Default (Total Cover), No Cover, Half, Three-Quarters or Total Cover. A portcullis set to Three-Quarters Cover gives Three-Quarters Cover to a target behind it; a line that also crosses an ordinary wall still gets Total Cover. The wall still has to block what Walls That Give Cover is set to, and an open door gives no cover. Walls set below Total Cover don't count when checking whether the attacker can see the target.

**Cover Obstacle regions.** Add the Cover Obstacle behavior to a region for terrain that is neither a wall nor a creature: it blocks Cover Lines up to the cover it is set to give, can ignore targets of chosen sizes or creature types, and has an **Interior Block Distance** for creatures inside it (0 always blocks, a larger value blocks once attacker and target are farther apart, Infinite never). An attacker inside the region is covered by the interior rule up to where its line leaves the region. On scenes with levels, a region only counts when it is on the level of the attacker or the target, or on one between them.

## Cover Engine

The module traces Cover Lines from the attacker corner with the clearest view to each corner of the target: 4 on square grids, 6 on hex grids, 8 for round tokens on gridless scenes. One blocked line gives Half Cover; 3 of 4, 4 of 6 or 6 of 8 give Three-Quarters Cover. Lines run in 3D and are tested at several heights of the target: a blocker has to hide at least half of the target's height for Half Cover and three quarters for Three-Quarters Cover (PHB 2024).

- **Corners Behind Walls**: how target corners that the token's own movement can't reach (e.g. a token pressed against a wall) count: as clear (default), left out when other corners are free (Dynamic), or as blocked. When every corner that can be reached is behind Total Cover, the target has Total Cover with each of them.
- **Attacker / Target / Blocking Creature Inset**: how far the corners are moved inward, so lines that only graze a wall end or a creature's edge don't count.

## Gridless Scenes

- **Gridless Distance**: the hover label's distance from edge to center (default) or edge to edge.
- **Gridless Token Shape**: new tokens on gridless scenes get a square or round shape, which the cover engine uses. Choosing a shape asks whether to change the existing tokens of the current or of every gridless scene.

## Hover Label

Select one of your tokens and hover another: a label in the style of the ruler shows the hovered token's cover against yours and the distance between them, elevation included. The GM sets what the label shows for everyone (off, cover only, or cover and distance); each player can turn it off for themselves and choose **Keep Labels on Targets**, the label position (above, on or below the token) and an offset. Labels refresh when tokens move, doors open or conditions change.

With Nik's DnD5e Tweaks' **Armor Class on Hover**, the cover icon moves into the AC label.

## Debug Lines

**Cover Debug Lines** draws every evaluated Cover Line for the GM (green clear, yellow Half, orange Three-Quarters, red Total), the token shapes of attacker, target and blocking creatures, the line-of-sight points, and an icon for what blocks each line. Players never see them: they would show hidden creatures.

## Cover Rules

After the geometry, rules can lower or skip the cover:

- **Built in.** Sharpshooter (ranged weapon attacks), Spell Sniper (spell attacks) and Sacred Flame ignore Half and Three-Quarters Cover. An equipped and attuned Wand of the War Mage ignores Half Cover on spell attacks. Items are recognised by their identifier.
- **Ignore Cover** item property: the item's attacks and saves ignore Half and Three-Quarters Cover, not Total Cover.
- **Active Effect changes.** **Reduce Target's Cover** (on the attacker) and **Increase Own Cover** (on the target) change cover by 1 to 3 steps for attacks, saving throws or both, optionally only for some cover levels or when a roll data condition holds (`@niks-dnd5e-cover.cover` is the cover being changed).
- Simple Cover's deprecated actor flags still work; the GM gets a notice naming the actors that use them.

## Moving from Simple Cover 5e

Turn Simple Cover 5e off and this module on (the two conflict). When a GM starts the world, the module once:

- copies Simple Cover's world settings (Library Mode becomes **Cover Automation**, switched the other way); each user's hover label settings are copied when they log in;
- recreates Simple Cover's Cover Obstacle region behaviors as this module's, with the same settings;
- switches Active Effect changes of type Simple Cover 5e (Increase Own Cover, Reduce Target's Cover) on world actors, their items, world items and unlinked tokens to this module's types. Items in compendiums are not changed.

Roll data conditions that use `@simplecover5e.cover` keep working. Macros only need the new module id.

## Compatibility

- **midi-qol**: midi-qol's integration only knows Simple Cover 5e, so midi's own cover calculation can't use this module yet. With midi-qol set to another cover calculator, this module's automation steps aside.
- **Nik's Wall Height** and **Wall Height**: Cover Lines and line of sight respect wall heights.
- **Nik's Rideable / Rideable**: a mount doesn't give cover against its rider.
- **Nik's Hide NPC Names / Hide NPC Names**: the roll dialog shows a hidden NPC's replacement name.
- **Nik's DnD5e Tweaks**: Armor Class on Hover places itself next to the hover label and shows the cover icon.

## For other modules

`game.modules.get("niks-dnd5e-cover").api` has the same functions as Simple Cover 5e's API; the hook `niksDnd5eCover.ready` fires with it in `ready`.

- `getCover({ attacker, target, scene?, activity?, attackMode?, includeEmbeddedCover?, debug? })` → `{ cover, bonus }`
- `getCoverForTargets({ attacker, targets?, … })` → `[{ target, result, los }]` (targets default to the user's)
- `getLOS(attacker, target)`, `getTokenTokenDistance(source, target)`
- `setDialogNote(dialogConfig, { icon, label, hint, target?, cover? })`: a note in the roll dialog, also in one that is already open (it shows the next time the dialog renders)
- `removeDialogNote(dialogConfig, target)`: removes the note set for that target
- `getLibraryMode()` / `setLibraryMode(enabled)`, `changeTokenShapes({ scene? })`

The attacker can also be a position `{ x, y, elevation?, level?, disposition? }`. Cover is one of `none`, `half`, `threeQuarters`, `total`; the bonus is null for Total Cover.

## License

MIT. Based on Simple Cover 5e, © 2026 Peterlankton (MIT). The Japanese translation is by ryotai-trpg.

---

Bugs and suggestions: [GitHub issues](https://github.com/nschoenwald/niks-dnd5e-cover/issues).

All modules by Nik, with what they do: **[nschoenwald.github.io](https://nschoenwald.github.io/)**
