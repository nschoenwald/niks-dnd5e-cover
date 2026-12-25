/**
 * Feature: Cover Conditions
 * Description: Keeps dnd5e's cover conditions (Half, Three-Quarters, Total Cover) on the targets in step with the
 *              worked-out cover, through the active GM for actors the roller doesn't own, and clears them on turn
 *              change, movement or from the token controls.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's cover-status)
 * @updated v14.0.1 (clearing covers every token of the combat's scene; the scope setting is gone)
 * @updated v14.2.0 (Silent Cover Conditions: no scrolling text for the conditions this module sets or removes)
 * @updated v14.3.0 (conditions are set once, when the roll is made, in one update for all targets; they're flagged, so
 *          conditions set by hand are kept and count)
 * @updated v14.4.0 (effects that change the AC's cover bonus count as cover)
 *
 * Changes from Simple Cover 5e:
 * - The GM sets a cover condition for a player only on an actor the player owns or has targeted (Simple Cover set
 *   it on any actor a player asked for).
 * - Clearing cover skips actors without a cover condition, and does nothing when no actor has one.
 */
import { COVER, COVER_STATUS_IDS } from "../constants.js";
import { MODULE_ID, debug, getSetting, log } from "../context.js";

export const QUERY_NAME = `${MODULE_ID}.setCoverStatus`;

/** Flag of the cover conditions this module sets. Conditions without it were set by hand (or by something else). */
const AUTO_FLAG = "auto";

/** Runs this client's changes of cover conditions one after the other, so each sees the result of the last. */
const queue = new foundry.utils.Semaphore(1);

/** Cover changes sent to the GM that haven't been answered. */
let pendingQueries = 0;

/**
 * Whether this module set an effect.
 * @param {ActiveEffect} effect
 * @returns {boolean}
 */
function isAutomatic(effect) {
    return effect.flags?.[MODULE_ID]?.[AUTO_FLAG] === true;
}

/**
 * Whether the scrolling text ("+(Half Cover)") shows for a change of the cover conditions. Foundry skips it for an
 * operation with `animate: false`, on every client.
 * @returns {boolean}
 */
function animateCoverChanges() {
    return !getSetting("silentCoverConditions");
}

/**
 * The strongest cover an actor has from effects other than the cover conditions this module sets: a condition set
 * by hand, an effect "Behind a Tower Shield" with the Three-Quarters Cover status, or an effect that changes the
 * cover bonus of the Armor Class (`system.attributes.ac.cover`; +2 to +4 is Half, +5 and more Three-Quarters Cover).
 * @param {Actor} actor
 * @returns {{ embeddedCover: string }}
 */
export function getActorCoverStates(actor) {
    // `overrides` holds only what effects set: the cover conditions reach the bonus later, in dnd5e's data preparation
    const bonus = Number(actor?.overrides?.system?.attributes?.ac?.cover) || 0;
    let order = COVER.ORDER.none;
    if (bonus >= COVER.BONUS.threeQuarters) order = COVER.ORDER.threeQuarters;
    else if (bonus >= COVER.BONUS.half) order = COVER.ORDER.half;
    for (const effect of actor?.appliedEffects ?? []) {
        if (isAutomatic(effect) || !effect.statuses?.size) continue;
        if (effect.statuses.has(COVER.IDS.total)) return { embeddedCover: "total" };
        if (effect.statuses.has(COVER.IDS.threeQuarters)) order = Math.max(order, COVER.ORDER.threeQuarters);
        else if (effect.statuses.has(COVER.IDS.half)) order = Math.max(order, COVER.ORDER.half);
    }
    return { embeddedCover: COVER.KEYS[order] };
}

/**
 * Whether an actor has a cover condition this module set.
 * @param {Actor} actor
 * @returns {boolean}
 */
export function hasAutomaticCover(actor) {
    return Boolean(actor?.effects?.some(isAutomatic));
}

/* -------------------------------------------- */
/*  Setting                                     */
/* -------------------------------------------- */

/**
 * Give actors the cover conditions of a roll, in one update for the actors this user owns and one request to the
 * active GM for the others.
 * @param {Map<string, string>} covers  Cover by actor uuid.
 * @returns {Promise<void>}
 */
export async function setCoverConditions(covers) {
    const own = [];
    const others = [];
    try {
        for (const [actorUuid, cover] of covers) {
            const actor = await fromUuid(actorUuid);
            if (!(actor instanceof Actor)) continue;
            if (actor.isOwner) own.push({ actor, cover });
            // While a request is on its way, this client can't tell what the actor will have
            else if (pendingQueries || (await getOperations(actor, cover)).length) others.push({ actorUuid, cover });
        }
        await Promise.all([applyCovers(own), requestCovers(others)]);
    } catch (err) {
        log("Setting cover conditions failed", err);
    }
}

/**
 * Ask the active GM to set cover conditions.
 * @param {{ actorUuid: string, cover: string }[]} covers
 */
async function requestCovers(covers) {
    if (!covers.length) return;
    const gm = game.users.activeGM;
    if (!gm) return debug("No active GM to set cover conditions");
    pendingQueries += 1;
    try {
        const result = await gm.query(QUERY_NAME, { covers }, { timeout: 8000 });
        if (!result?.ok) debug("The GM's client didn't set every cover condition", result);
    } finally {
        pendingQueries -= 1;
    }
}

/**
 * GM side of {@link setCoverConditions}: registered in `CONFIG.queries`.
 * @param {{ covers?: { actorUuid: string, cover: string }[] }} data
 * @param {{ user: User }} context  The querying user (from core, not from the payload).
 * @returns {Promise<{ ok: boolean, refused: string[] }>}  `refused`: the actors whose cover wasn't changed.
 */
export async function onSetCoverStatusQuery(data, { user } = {}) {
    if (!game.user.isGM || !Array.isArray(data?.covers)) return { ok: false, refused: [] };
    const allowed = [];
    const refused = [];
    for (const { actorUuid, cover } of data.covers) {
        const actor = await fromUuid(actorUuid);
        if ((actor instanceof Actor) && COVER.KEYS.includes(cover) && isAllowed(user, actor)) allowed.push({ actor, cover });
        else refused.push(actorUuid);
    }
    await applyCovers(allowed);
    return { ok: !refused.length, refused };
}

/**
 * A player may change the cover of actors they own (their own saving throw) or have targeted (their attack). Foundry
 * only keeps other users' targets for the scene this client views: for a player on another scene, a visible token of
 * the actor on that scene has to do.
 * @param {User} user
 * @param {Actor} actor
 * @returns {boolean}
 */
function isAllowed(user, actor) {
    if (!user) return false;
    if (user.isGM || actor.testUserPermission(user, "OWNER")) return true;
    if (user.viewedScene === canvas?.scene?.id) return Array.from(user.targets ?? []).some(token => token.actor === actor);
    return Boolean(game.scenes.get(user.viewedScene)?.tokens.some(td => !td.hidden && (td.actor === actor)));
}

/**
 * Apply cover conditions in one update.
 * @param {{ actor: Actor, cover: string }[]} covers
 * @returns {Promise<void>}
 */
async function applyCovers(covers) {
    if (!covers.length) return;
    await queue.add(async () => {
        const operations = [];
        for (const { actor, cover } of covers) operations.push(...await getOperations(actor, cover));
        if (operations.length) await foundry.documents.modifyBatch(operations);
    });
}

/**
 * The database operations that give an actor a cover condition and remove this module's other ones. Cover the actor
 * has from elsewhere (set by hand, another effect) is left alone, and no condition is added when it's as good.
 * @param {Actor} actor
 * @param {string} cover
 * @returns {Promise<object[]>}
 */
async function getOperations(actor, cover) {
    const animate = animateCoverChanges();
    const { embeddedCover } = getActorCoverStates(actor);
    const statusId = (COVER.ORDER[cover] > COVER.ORDER[embeddedCover]) ? COVER.IDS[cover] : null;
    const effectId = statusId ? CONFIG.statusEffects[statusId]?._id : null;
    const operations = [];
    if (effectId && !actor.effects.has(effectId)) {
        const effect = await getDocumentClass("ActiveEffect").fromStatusEffect(statusId, { parent: actor });
        const data = foundry.utils.mergeObject(effect.toObject(), { flags: { [MODULE_ID]: { [AUTO_FLAG]: true } } });
        operations.push({ action: "create", documentName: "ActiveEffect", parent: actor, data: [data], keepId: true, animate });
    }
    const ids = actor.effects.filter(e => isAutomatic(e) && (e.id !== effectId)).map(e => e.id);
    if (ids.length) operations.push({ action: "delete", documentName: "ActiveEffect", parent: actor, ids, animate });
    return operations;
}

/* -------------------------------------------- */
/*  Clearing                                    */
/* -------------------------------------------- */

/**
 * Remove cover conditions from every token of a scene. Cover conditions are set on targets, which need not be
 * combatants.
 * @param {Scene|null} scene
 * @param {object} [options]
 * @param {boolean} [options.all=false]  Also conditions set by hand, not only the ones this module set.
 * @returns {Promise<void>}
 */
export async function clearCover(scene, { all = false } = {}) {
    if (!scene) return;
    try {
        await queue.add(async () => {
            const animate = animateCoverChanges();
            const conditionIds = new Set(COVER_STATUS_IDS.map(id => CONFIG.statusEffects[id]?._id));
            const operations = [];
            for (const actor of new Set(scene.tokens.map(td => td.actor))) {
                if (!actor) continue;
                const ids = actor.effects.filter(e => isAutomatic(e) || (all && conditionIds.has(e.id))).map(e => e.id);
                if (ids.length) operations.push({ action: "delete", documentName: "ActiveEffect", parent: actor, ids, animate });
            }
            if (operations.length) await foundry.documents.modifyBatch(operations);
        });
    } catch (err) {
        log("Clearing cover conditions failed", err);
    }
}
