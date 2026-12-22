/**
 * Other modules: what the cover engine and the automation need to know about them.
 *
 * - Rideable / Nik's Rideable: a mount doesn't block the lines of its own riders, or lines aimed at them.
 * - Wall Height (the original, id "wall-height"): its height check reads the `b` / `t` bounds of the vision source,
 *   so the cover engine uses core's collision test and passes the elevation range of the line.
 * - Nik's Wall Height: the engine reads its height flags with the walls.
 * - Limits, Monk's Wall Enhancement: they change core's collision test, so the engine uses it instead of the walls
 *   (Monk's only on scenes with its one-way doors option).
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

/** Modules that change which walls core's collision test finds, beyond what the walls' own data says. */
const COLLISION_MODULES = ["wall-height", "limits"];

/**
 * Whether walls have to be tested with core's collision test, because a module changes it. Monk's Wall Enhancement
 * only does while the viewed scene has its one-way doors option on (it reads the flag of `canvas.scene`).
 * @param {string} type  Wall restriction type.
 * @returns {boolean}
 */
export function changesWallCollision(type) {
    const monksWalls = "monks-wall-enhancement";
    return COLLISION_MODULES.some(isActive)
        || (isActive(monksWalls) && Boolean(canvas?.scene?.flags?.[monksWalls]?.["use-one-way-door"]))
        || (CONFIG.Canvas.polygonBackends[type] !== foundry.canvas.geometry.ClockwiseSweepPolygon);
}

/**
 * The height range Nik's Wall Height gives a wall, or null: a line that crosses the wall from `bottom` (included) to
 * `top` (excluded) is blocked. Same rules as its `getWallHeight`.
 * @param {WallDocument} wall
 * @returns {{ bottom: number, top: number }|null}
 */
export function getWallHeightRange(wall) {
    const flags = isActive("niks-wall-height") ? wall?.flags?.["niks-wall-height"] : null;
    if (!flags) return null;
    const bottom = Number.isFinite(flags.bottom) ? flags.bottom : -Infinity;
    const top = Number.isFinite(flags.top) ? flags.top : Infinity;
    return (top < bottom) ? null : { bottom, top };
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
