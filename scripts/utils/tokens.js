/**
 * Token helpers of the cover engine: heights, prone mode, shapes, which tokens block.
 *
 * @introduced v14.0.0
 */
import { getSetting } from "../context.js";

/**
 * @typedef {{ x: number, y: number, elevation?: number, level?: string|object|null, disposition?: number }} Position
 */

/**
 * Scale a height above a token's base elevation by the prone setting.
 * @param {TokenDocument|Position} tokenDoc
 * @param {number} height
 * @returns {number}
 */
export function applyProneMode(tokenDoc, height) {
    if (!tokenDoc?.actor?.statuses?.has?.("prone")) return height;
    const mode = getSetting("proneCreatures");
    if (mode === "half") return height * 0.5;
    if (mode === "lowerSize") {
        const depth = Number(tokenDoc.depth) || 0;
        if (!depth) return height;
        const lower = (depth > 1) ? Math.max(depth - 1, 0.5) : (depth * 0.5);
        return height * (lower / depth);
    }
    return height;
}

/**
 * Height of a creature in grid distance units (0 without an actor).
 * @param {TokenDocument|Position} td
 * @returns {number}
 */
export function getCreatureHeight(td) {
    if (!td?.actor) return 0;
    const grid = td.parent?.grid ?? canvas?.scene?.grid;
    return applyProneMode(td, (Number(td.depth) || 0) * (Number(grid?.distance) || 0));
}

/**
 * Half the smaller side of a token in pixels, or null for a plain position.
 * @param {Token|TokenDocument|Position} token
 * @returns {number|null}
 */
export function getTokenExternalRadius(token) {
    const doc = token?.document ?? token;
    const size = doc?.getSize?.();
    if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height)) return null;
    return Math.min(size.width, size.height) / 2;
}

/**
 * Whether a token is marked defeated (status or combatant).
 * @param {Token|TokenDocument} token
 * @returns {boolean}
 */
export function isDefeatedToken(token) {
    const doc = token?.document ?? token;
    if (!doc?.hasStatusEffect) return false;
    return doc.hasStatusEffect(CONFIG.specialStatusEffects.DEFEATED) || (doc.combatant?.isDefeated === true);
}

/**
 * Whether a token blocks Cover Lines as a creature: it has an actor with a height and hit points, isn't hidden,
 * defeated or ethereal. Tokens without an actor are props, not creatures.
 * @param {TokenDocument} doc
 * @returns {boolean}
 */
export function isBlockingCreatureToken(doc) {
    if (!doc || doc.hidden) return false;
    const actor = doc.actor;
    if (!actor) return false;
    if (isDefeatedToken(doc)) return false;
    if (actor.statuses?.has("ethereal")) return false;
    return actor.system?.attributes?.hp?.max !== 0;
}

/**
 * Whether a token uses an ellipse shape.
 * @param {TokenDocument|Position} tokenDoc
 * @returns {boolean}
 */
export function isEllipse(tokenDoc) {
    return (tokenDoc?.shape === CONST.TOKEN_SHAPES.ELLIPSE_1) || (tokenDoc?.shape === CONST.TOKEN_SHAPES.ELLIPSE_2);
}
