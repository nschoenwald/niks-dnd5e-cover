/**
 * Feature: Cover Conditions
 * Description: Keeps dnd5e's cover conditions (Half, Three-Quarters, Total Cover) on the targets in step with the
 *              worked-out cover, through the active GM for actors the roller doesn't own, and clears them on turn
 *              change, movement or from the token controls.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's cover-status)
 * @updated v14.0.1 (clearing covers every token of the combat's scene; the scope setting is gone)
 * @updated v14.2.0 (Silent Cover Conditions: no scrolling text for the conditions this module sets or removes)
 *
 * Changes from Simple Cover 5e:
 * - The GM sets a cover condition for a player only on an actor the player owns or has targeted (Simple Cover set
 *   it on any actor a player asked for).
 * - Clearing cover skips actors without a cover condition, and does nothing when no actor has one.
 */
import { COVER, COVER_STATUS_IDS } from "../constants.js";
import { MODULE_ID, debug, getSetting, log } from "../context.js";

export const QUERY_NAME = `${MODULE_ID}.setCoverStatus`;

/** Per actor uuid: a semaphore that serializes cover changes. */
const semaphores = new Map();

/**
 * Ids of the dnd5e cover status effects (`CONFIG.statusEffects` looks them up by status id).
 * @returns {Set<string>}
 */
function systemCoverEffectIds() {
    return new Set(COVER_STATUS_IDS.map(id => CONFIG.statusEffects[id]?._id).filter(Boolean));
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
 * The strongest cover an actor has from effects other than the cover conditions this module sets, e.g. an
 * effect "Behind a Tower Shield" with the Three-Quarters Cover status.
 * @param {Actor} actor
 * @returns {{ embeddedCover: string }}
 */
export function getActorCoverStates(actor) {
    const systemIds = systemCoverEffectIds();
    let order = 0;
    for (const effect of actor?.appliedEffects ?? []) {
        if (systemIds.has(effect.id) || !effect.statuses?.size) continue;
        if (effect.statuses.has(COVER.IDS.total)) return { embeddedCover: "total" };
        if (effect.statuses.has(COVER.IDS.threeQuarters)) order = Math.max(order, COVER.ORDER.threeQuarters);
        else if (effect.statuses.has(COVER.IDS.half)) order = Math.max(order, COVER.ORDER.half);
    }
    return { embeddedCover: COVER.KEYS[order] };
}

/* -------------------------------------------- */

/**
 * Set an actor's cover condition, directly when this user may, else through the active GM.
 * @param {string} actorUuid
 * @param {string} cover
 * @returns {Promise<boolean>}  Whether the condition was set.
 */
export async function setCoverStatus(actorUuid, cover) {
    if (!COVER.KEYS.includes(cover)) return false;
    try {
        const actor = await fromUuid(actorUuid);
        if (!(actor instanceof Actor)) return false;
        if (currentCover(actor) === cover) return true;
        if (actor.isOwner) {
            await applyCoverStatus(actor, cover);
            return true;
        }
        const gm = game.users.activeGM;
        if (!gm) {
            debug("No active GM to set a cover condition");
            return false;
        }
        const result = await gm.query(QUERY_NAME, { actorUuid, cover }, { timeout: 8000 });
        return Boolean(result?.ok);
    } catch (err) {
        log("Setting a cover condition failed", err);
        return false;
    }
}

/**
 * GM side of {@link setCoverStatus}: registered in `CONFIG.queries`.
 * @param {{ actorUuid?: string, cover?: string }} data
 * @param {{ user: User }} context  The querying user (from core, not from the payload).
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
export async function onSetCoverStatusQuery(data, { user } = {}) {
    if (!game.user.isGM) return { ok: false, reason: "not-gm" };
    const { actorUuid, cover = "none" } = data ?? {};
    if (!COVER.KEYS.includes(cover)) return { ok: false, reason: "invalid-cover" };
    const actor = await fromUuid(actorUuid);
    if (!(actor instanceof Actor)) return { ok: false, reason: "no-actor" };
    if (!isAllowed(user, actor)) return { ok: false, reason: "not-allowed" };
    await applyCoverStatus(actor, cover);
    return { ok: true };
}

/**
 * A player may change the cover of actors they own (their own saving throw) or have targeted (their attack).
 * @param {User} user
 * @param {Actor} actor
 * @returns {boolean}
 */
function isAllowed(user, actor) {
    if (!user) return false;
    if (user.isGM || actor.testUserPermission(user, "OWNER")) return true;
    for (const token of user.targets ?? []) {
        if (token.actor === actor) return true;
    }
    return false;
}

/**
 * The cover condition an actor has (from any source), as a cover key.
 * @param {Actor} actor
 * @returns {string}
 */
function currentCover(actor) {
    if (actor.statuses.has(COVER.IDS.total)) return "total";
    if (actor.statuses.has(COVER.IDS.threeQuarters)) return "threeQuarters";
    if (actor.statuses.has(COVER.IDS.half)) return "half";
    return "none";
}

/**
 * Apply a cover condition, serialized per actor.
 * @param {Actor} actor
 * @param {string} cover
 * @returns {Promise<void>}
 */
async function applyCoverStatus(actor, cover) {
    let semaphore = semaphores.get(actor.uuid);
    if (!semaphore) {
        semaphore = new foundry.utils.Semaphore(1);
        semaphores.set(actor.uuid, semaphore);
    }
    try {
        await semaphore.add(toggleCoverStatus, actor, cover);
    } finally {
        if (!semaphore.active && !semaphore.remaining) semaphores.delete(actor.uuid);
    }
}

/**
 * Switch an actor to a cover condition. dnd5e removes the other cover conditions (one exclusive group).
 * @param {Actor} actor
 * @param {string} cover
 */
async function toggleCoverStatus(actor, cover) {
    const animate = animateCoverChanges();
    const statusId = COVER.IDS[cover];
    const statusEffectId = statusId ? CONFIG.statusEffects[statusId]?._id : null;
    if (statusId && !actor.statuses.has(statusId)) {
        // What dnd5e's toggleStatusEffect does (create, then remove the other cover conditions of its exclusive
        // group), with the `animate` option, which toggleStatusEffect doesn't pass on
        const ActiveEffect = getDocumentClass("ActiveEffect");
        const effect = await ActiveEffect.fromStatusEffect(statusId, { parent: actor });
        await ActiveEffect.create(effect.toObject(), { parent: actor, keepId: true, animate });
    }
    const systemIds = systemCoverEffectIds();
    const ids = actor.effects.filter(e => systemIds.has(e.id) && (e.id !== statusEffectId)).map(e => e.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids, { animate });
}

/* -------------------------------------------- */

/**
 * Remove the cover conditions this module manages from every token of the combat's scene (or of the viewed scene
 * without a combat). Cover conditions are set on targets, which need not be combatants.
 * @param {Combat|null} combat
 * @returns {Promise<void>}
 */
export async function clearSystemCoverEffects(combat) {
    try {
        const systemIds = systemCoverEffectIds();
        const animate = animateCoverChanges();
        const operations = [];
        const seen = new Set();
        for (const actor of resolveActors(combat)) {
            if (!actor || seen.has(actor.uuid)) continue;
            seen.add(actor.uuid);
            if (!COVER_STATUS_IDS.some(id => actor.statuses.has(id))) continue;
            const ids = actor.effects.filter(e => systemIds.has(e.id)).map(e => e.id);
            if (ids.length) operations.push({ action: "delete", documentName: "ActiveEffect", parent: actor, ids, animate });
        }
        if (operations.length) await foundry.documents.modifyBatch(operations);
    } catch (err) {
        log("Clearing cover conditions failed", err);
    }
}

/**
 * Actors of the tokens of the combat's scene, or of the viewed scene without a combat.
 * @param {Combat|null} combat
 * @returns {Actor[]}
 */
function resolveActors(combat) {
    const scene = combat?.scene ?? combat?.combatants.find(c => c.token)?.token?.parent ?? canvas?.scene;
    return (scene?.tokens.contents ?? []).map(td => td.actor);
}
