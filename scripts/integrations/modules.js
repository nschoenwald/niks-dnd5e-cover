/**
 * Other modules: what the cover engine and the automation need to know about them.
 *
 * - Rideable / Nik's Rideable: a mount doesn't block the lines of its own riders, or lines aimed at them.
 * - Wall Height (the original, id "wall-height"): its height check reads the `b` / `t` bounds of the vision source,
 *   so the cover engine passes the elevation range of the line. Nik's Wall Height needs nothing: it wraps core's
 *   collision test and checks heights with the elevated points this module already passes.
 * - Hide NPC Names / Nik's Hide NPC Names: the roll dialog's cover note uses the hidden name.
 * - midi-qol: when its cover calculation is on, midi owns cover and this module's automation steps aside.
 *
 * @introduced v14.0.0
 */

/** Riders flag of each Rideable variant: [module id, flag scope]. */
const RIDEABLE_FLAGS = [["niks-rideable", "niks-rideable"], ["Rideable", "Rideable"]];

/**
 * @param {string} id
 * @returns {boolean}
 */
function isActive(id) {
    return game.modules.get(id)?.active === true;
}

/**
 * Ids of the tokens riding a token, for every active Rideable variant.
 * @param {TokenDocument} tokenDoc
 * @returns {string[]}
 */
export function getRiderIds(tokenDoc) {
    const ids = [];
    for (const [moduleId, scope] of RIDEABLE_FLAGS) {
        if (!isActive(moduleId)) continue;
        const riders = tokenDoc?.flags?.[scope]?.RidersFlag;
        if (Array.isArray(riders)) ids.push(...riders);
    }
    return ids;
}

/**
 * Whether the original Wall Height module is active (see the file header for Nik's Wall Height).
 * @returns {boolean}
 */
export function isWallHeightActive() {
    return isActive("wall-height");
}

/**
 * Whether wall collisions can depend on the elevation of a line: with either Wall Height module.
 * @returns {boolean}
 */
export function wallsDependOnElevation() {
    return isActive("wall-height") || isActive("niks-wall-height");
}

/**
 * The elevation bounds the original Wall Height compares with a wall's height range.
 * @param {...number} elevations
 * @returns {{ b?: number, t?: number }}
 */
export function getWallHeightBounds(...elevations) {
    if (!isWallHeightActive()) return {};
    return { b: Math.min(...elevations), t: Math.max(...elevations) };
}

/**
 * The name Hide NPC Names (either variant) shows for an actor, or null.
 * @param {Actor} actor
 * @returns {string|null}
 */
export function getHiddenNpcName(actor) {
    if (!actor) return null;
    const api = (isActive("niks-hide-npc-names") && game.modules.get("niks-hide-npc-names")?.api)
        || (isActive("hide-npc-names") && game.hnn) || null;
    return api?.getReplacementInfo?.(actor)?.displayName ?? null;
}

/**
 * Whether midi-qol has another module calculate cover, so this module's roll automation must step aside.
 * midi's "dnd5eStatus" option reads the cover conditions this module sets, so it doesn't count; neither does a
 * calculator module that isn't active (midi then calculates nothing).
 * @returns {boolean}
 */
export function isMidiCoverActive() {
    if (!isActive("midi-qol")) return false;
    let calculation;
    try {
        calculation = game.settings.get("midi-qol", "ConfigSettings")?.optionalRules?.coverCalculation;
    } catch {
        return false;
    }
    if (!calculation || (calculation === "none") || (calculation === "dnd5eStatus")) return false;
    return isActive(calculation);
}

/**
 * Whether midi-qol lets the actor ignore walls: walls then give three-quarters cover instead of total cover.
 * @param {Actor|null} actor
 * @returns {boolean}
 */
export function ignoresWalls(actor) {
    return Boolean(actor?.flags?.["midi-qol"]?.ignoreWalls);
}
