/**
 * Public API: `game.modules.get("niks-dnd5e-cover").api`, from `init` on. The `niksDnd5eCover.ready` hook fires with
 * it in `ready`. Same functions as Simple Cover 5e's API, so macros only need the new module id.
 *
 * - `getCover({ attacker, target, scene?, debug?, activity?, attackMode?, includeEmbeddedCover? })` → `{ cover, bonus }`
 * - `getCoverForTargets({ attacker, targets?, scene?, debug?, activity?, attackMode?, includeEmbeddedCover? })`
 *   → `[{ target, result, los }]` (targets default to the user's targets)
 * - `getLOS(attacker, target, { scene }?)` → `{ hasLOS, targetLosPoints }`
 * - `getTokenTokenDistance(source, target)` → distance in scene units
 * - `setDialogNote(dialogConfig, { icon, label, hint, target?, cover? })`: a note in the roll dialog
 * - `removeDialogNote(dialogConfig, target)`: remove the note set for a target
 * - `getLibraryMode()` / `setLibraryMode(enabled)`: Library Mode is Cover Automation switched off
 * - `changeTokenShapes({ scene? })`: give the tokens of gridless scenes the Gridless Token Shape (GM)
 *
 * An attacker can be a token, a token document, or a position `{ x, y, elevation?, level?, disposition? }`.
 *
 * @introduced v14.0.0
 * @updated v14.3.0 (engine results come from the shared cache, cover/cache.js)
 * @updated v14.4.0 (`removeDialogNote`)
 */
import { clearCoverDebug, drawCoverDebug } from "./canvas/debug.js";
import { getTokenTokenDistance } from "./canvas/distance.js";
import { changeTokenShapes } from "./canvas/token-shape.js";
import { COVER } from "./constants.js";
import { MODULE_ID, getSetting } from "./context.js";
import { evaluatePair } from "./cover/cache.js";
import CoverEvaluation from "./cover/evaluation.js";
import { getActivityRollData, ignoresCover } from "./cover/rules.js";
import { getActorCoverStates } from "./cover/status.js";

/**
 * Whether to collect debug geometry, clearing the previous drawing. Debug lines are drawn for the GM only: they
 * show creatures the players may not see.
 * @param {boolean|null} debug  Null follows the setting.
 * @returns {boolean}
 */
function resolveDebug(debug) {
    if (!game.user.isGM) return false;
    const on = (debug === null) ? Boolean(getSetting("debugCover")) : Boolean(debug);
    if (on) clearCoverDebug();
    return on;
}

/**
 * Cover between one attacker and one target.
 * @param {object} options
 * @returns {{ cover: string, bonus: number|null }|null}
 */
export function getCover({ attacker, target, scene, debug = null, activity = null, attackMode = "", includeEmbeddedCover = false } = {}) {
    const attackerDoc = attacker?.document ?? attacker;
    const targetDoc = target?.document ?? target;
    if (!attackerDoc || !targetDoc) return null;
    scene ??= attackerDoc.parent ?? targetDoc.parent ?? canvas?.scene;
    if (!scene || (targetDoc.parent !== scene)) return null;

    const debugOn = resolveDebug(debug);
    const rollData = activity ? getActivityRollData(activity, attackMode) : null;
    const { result, los } = evaluateTargetCover(attackerDoc, targetDoc, scene, {
        activity, attackMode, includeEmbeddedCover, debug: debugOn, rollData
    });
    if (debugOn) draw(result, los);
    return result;
}

/**
 * Cover between one attacker and several targets.
 * @param {object} options
 * @returns {{ target: object, result: object, los: object }[]}
 */
export function getCoverForTargets({ attacker, targets = null, scene, debug = null, activity = null, attackMode = "", includeEmbeddedCover = false } = {}) {
    const attackerDoc = attacker?.document ?? attacker;
    if (!attackerDoc) return [];
    scene ??= attackerDoc.parent ?? canvas?.scene;
    if (!scene) return [];

    const debugOn = resolveDebug(debug);
    const rollData = activity ? getActivityRollData(activity, attackMode) : null;
    const out = [];
    for (const t of Array.from(targets ?? game.user?.targets ?? [])) {
        const targetDoc = t?.document ?? t;
        if (!targetDoc || (targetDoc.parent !== scene)) continue;
        const { result, los } = evaluateTargetCover(attackerDoc, targetDoc, scene, {
            activity, attackMode, includeEmbeddedCover, debug: debugOn, rollData
        });
        out.push({ los, result, target: t });
        if (debugOn) draw(result, los);
    }
    return out;
}

/**
 * @param {object} result
 * @param {object} los
 */
function draw(result, los) {
    if (!result.debugSegments?.length && !los.targetLosPoints?.length) return;
    drawCoverDebug({ segments: result.debugSegments ?? [], targetLosPoints: los.targetLosPoints ?? [], tokenShapes: result.debugTokenShapes });
}

/**
 * Engine result, then cover effects on the target, then the cover rules of the activity.
 * @returns {{ result: object, los: object }}
 */
function evaluateTargetCover(attackerDoc, targetDoc, scene, { debug, activity, attackMode, includeEmbeddedCover, rollData }) {
    const { los: tested, ...result } = evaluatePair(attackerDoc, targetDoc, scene, { debug });
    const los = tested ?? { hasLOS: true, targetLosPoints: [] };
    let cover = result.cover ?? "none";
    let bonus = result.bonus;

    if (includeEmbeddedCover) {
        const { embeddedCover } = getActorCoverStates(targetDoc.actor);
        if (COVER.ORDER[embeddedCover] > COVER.ORDER[cover]) {
            cover = embeddedCover;
            bonus = COVER.BONUS[embeddedCover];
        }
    }
    // The cover before the rules and the feats, items and effects that changed it, for the roll dialog note
    result.sceneCover = cover;
    result.coverSources = [];
    if (activity) {
        const ruled = ignoresCover(activity, cover, targetDoc.actor, attackMode, rollData);
        ({ cover, bonus } = ruled);
        result.coverSources = ruled.sources;
    }
    result.cover = cover;
    result.bonus = bonus;
    return { result, los };
}

/**
 * Add a note (icon, label, hint) to the roll dialog of this roll workflow.
 * @param {object} dialogConfig  Dialog configuration (or the dialog).
 * @param {object} [note]
 */
export function setDialogNote(dialogConfig, note = {}) {
    if (!dialogConfig) return;
    dialogConfig.options ??= {};
    const data = (dialogConfig.options[MODULE_ID] ??= {});
    data.notes ??= [];
    const { cover, target, icon = "", label = "", hint = "", ...metadata } = note;
    const targetId = (target == null) ? null : String(target);
    const noteData = {
        ...metadata, cover: cover ?? null, target: targetId,
        icon: String(icon ?? ""), label: String(label ?? ""), hint: String(hint ?? "")
    };
    const index = (targetId === null) ? -1 : data.notes.findIndex(n => n.target === targetId);
    if (index !== -1) data.notes[index] = noteData;
    else data.notes.push(noteData);
}

/**
 * Remove a target's note from a roll dialog. An open dialog drops it the next time it renders.
 * @param {object} dialogConfig  Dialog configuration (or the dialog).
 * @param {string} target        The target the note was set with.
 */
export function removeDialogNote(dialogConfig, target) {
    if (target == null) return;
    const notes = dialogConfig?.options?.[MODULE_ID]?.notes;
    const index = notes?.findIndex(note => note.target === String(target)) ?? -1;
    if (index !== -1) notes.splice(index, 1);
}

/**
 * @param {TokenDocument|object} attackerDoc
 * @param {TokenDocument} targetDoc
 * @param {{ scene?: Scene }|null} [ctx]
 * @returns {object|null}
 */
function getLOS(attackerDoc, targetDoc, ctx = null) {
    const attacker = attackerDoc?.document ?? attackerDoc;
    const target = targetDoc?.document ?? targetDoc;
    const scene = ctx?.scene ?? target?.parent ?? canvas?.scene;
    if (!scene || !attacker || !target) return null;
    return new CoverEvaluation(attacker, target, scene).evaluateLOS();
}

/**
 * Build the API object. Called in `init`.
 * @returns {object}
 */
export function createApi() {
    return Object.freeze({
        getCover,
        getCoverForTargets,
        getLOS,
        getTokenTokenDistance,
        setDialogNote,
        removeDialogNote,
        changeTokenShapes,
        getLibraryMode: () => !getSetting("enableCoverAutomation"),
        setLibraryMode: async (enabled) => {
            if (!game.user.isGM) return false;
            await game.settings.set(MODULE_ID, "enableCoverAutomation", !enabled);
            return true;
        }
    });
}
