/**
 * Feature: Cover Automation
 * Description: Works out cover when an attack or a Dexterity saving throw is rolled: the target AC or the save bonus
 *              includes it, the roll dialog notes it (with a menu to change it for this roll), the target gets the
 *              cover condition, and a save against Total Cover is stopped. Clears the conditions on turn change or
 *              movement.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's cover-automation)
 * @updated v14.1.2 (stores the scene's cover and the rules that changed it for the roll dialog note)
 * @updated v14.0.1 (always clears on turn change, end of combat and movement in combat; no settings)
 *
 * Changes from Simple Cover 5e:
 * - Area saves find the area's region on the scene of the roll, not on the scene the user views, and measure from the
 *   point of origin of cones, lines and circles (Simple Cover used the middle of the area's bounding box, and gave
 *   no cover at all when the user viewed another scene).
 * - Attacker and save tokens are found as documents, so rolls work on scenes the user doesn't view.
 * - Changing the attack mode in the dialog updates the target AC of the roll being built too.
 * - The roll dialog asks the GM to change a cover condition only when the cover selection changed (it asked for
 *   every target on every change of the form, e.g. toggling advantage).
 * - Steps aside only when midi-qol has another module calculate cover (see integrations/modules.js).
 */
import { COVER, COVER_TARGETS_PATH } from "../constants.js";
import { MODULE_ID, getSetting } from "../context.js";
import { getCover, getCoverForTargets } from "../api.js";
import { isMidiCoverActive } from "../integrations/modules.js";
import { isDefeatedToken } from "../utils/tokens.js";
import { applyDialogCoverOverride } from "../apps/roll-dialog.js";
import { clearSystemCoverEffects, setCoverStatus } from "./status.js";

/** Range units of areas that start at the caster. */
const SELF_UNITS = new Set(["self", "touch", "special"]);

/** Shape types whose `x` / `y` is the area's point of origin. */
const ORIGIN_SHAPES = new Set(["cone", "line", "circle", "ellipse", "ring"]);

/**
 * Whether the roll automation runs.
 * @param {Combat|null} [combat]
 * @returns {boolean}
 */
export function rollAutomationEnabled(combat = game.combats?.active) {
    if (!getSetting("enableCoverAutomation") || isMidiCoverActive()) return false;
    return !getSetting("onlyInCombat") || Boolean(combat);
}

/**
 * Register the hooks. Called in `init`.
 */
export function initAutomation() {
    Hooks.on("combatTurnChange", onCombatChange);
    Hooks.on("deleteCombat", onCombatChange);
    Hooks.on("moveToken", onMoveToken);
    Hooks.on("dnd5e.preRollAttack", onPreRollAttack);
    Hooks.on("dnd5e.preRollSavingThrow", onPreRollSavingThrow);
    Hooks.on("dnd5e.postSavingThrowRollConfiguration", onPostSavingThrowRollConfiguration);
    Hooks.on("dnd5e.buildAttackRollConfig", onBuildAttackRollConfig);
    Hooks.on("dnd5e.buildSavingThrowRollConfig", onBuildSavingThrowRollConfig);
}

/* -------------------------------------------- */
/*  Clearing                                    */
/* -------------------------------------------- */

/**
 * @param {Combat} combat
 */
async function onCombatChange(combat) {
    if (!game.users.activeGM?.isSelf || !rollAutomationEnabled(combat)) return;
    await clearSystemCoverEffects(combat);
}

async function onMoveToken() {
    const combat = game.combats?.active;
    if (!combat || !game.users.activeGM?.isSelf || !rollAutomationEnabled(combat)) return;
    await clearSystemCoverEffects(combat);
}

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

/**
 * The token document of a chat speaker.
 * @param {object} speaker
 * @returns {TokenDocument|null}
 */
function getSpeakerToken(speaker) {
    if (!speaker?.scene || !speaker?.token) return null;
    return game.scenes.get(speaker.scene)?.tokens.get(speaker.token) ?? null;
}

/**
 * Write a target's AC into the pending message, and into the roll's target when there is one target.
 * @param {object} options
 */
function setAttackCoverBonus({ desiredBonus, targetActor, singleTarget = true, config, message }) {
    let newAC = null;
    if (desiredBonus !== null) {
        const ac = targetActor?.system?.attributes?.ac;
        if (!ac) return;
        newAC = Number.isFinite(ac.override)
            ? ac.override
            : Math.max(ac.min ?? 0, (ac.base ?? 0) + (ac.shield ?? 0) + (ac.bonus ?? 0) + desiredBonus);
    }
    for (const t of message?.data?.system?.targets ?? []) {
        if ((t?.actor ?? t?.uuid) !== targetActor.uuid) continue;
        t.ac = newAC;
        break;
    }
    if (singleTarget && config) config.target = (newAC === null) ? null : Math.max(0, newAC);
}

/**
 * Store a target's cover for the roll dialog and the GM indicator.
 * @param {object} message
 * @param {Actor} actor
 * @param {string} cover
 * @param {object|null} [result]  The cover result: `sceneCover` before the rules, `coverSources` that changed it.
 */
function setCoverTarget(message, actor, cover, result = null) {
    if (!message || !actor || !COVER.KEYS.includes(cover)) return;
    const sceneCover = COVER.KEYS.includes(result?.sceneCover) ? result.sceneCover : cover;
    const sources = (sceneCover !== cover) ? (result?.coverSources ?? []) : [];
    // "Only with cover" also shows a note when a feat, item or effect took the cover away
    const mode = getSetting("coverHints");
    if ((mode !== "always") && ((mode !== "conditional") || ((cover === "none") && !sources.length))) return;
    let targets = foundry.utils.getProperty(message, COVER_TARGETS_PATH);
    if (!Array.isArray(targets)) {
        targets = [];
        foundry.utils.setProperty(message, COVER_TARGETS_PATH, targets);
    }
    const data = { newCover: null, originalCover: cover, uuid: actor.uuid };
    if (sources.length) Object.assign(data, { sceneCover, sources });
    const index = targets.findIndex(t => t.uuid === actor.uuid);
    if (index >= 0) targets[index] = data;
    else targets.push(data);
}

/**
 * Apply a cover bonus to a Dexterity saving throw roll configuration.
 * @param {object} rollConfig
 * @param {number|null} bonus
 * @param {string} cover
 */
function setSaveCoverBonus(rollConfig, bonus, cover) {
    if (!rollConfig) return;
    rollConfig.data ??= {};
    rollConfig.options ??= {};
    rollConfig.options[MODULE_ID] ??= {};
    rollConfig.options[MODULE_ID].totalCover = cover === "total";
    rollConfig.data.cover = bonus ?? 0;
}

/* -------------------------------------------- */
/*  Attacks                                     */
/* -------------------------------------------- */

/**
 * Hook dnd5e.preRollAttack.
 * @param {object} config
 * @param {object} dialog
 * @param {object} message
 */
export function onPreRollAttack(config, dialog, message) {
    if (!rollAutomationEnabled()) return;
    const activity = config.subject ?? null;
    const actor = activity?.actor;
    if (!actor) return;
    const attacker = getSpeakerToken(message?.data?.speaker ?? ChatMessage.getSpeaker({ actor }));
    if (!attacker) return;
    const targets = Array.from(game.user.targets).filter(t => t?.document && !isDefeatedToken(t));
    if (!targets.length) return;

    const results = getCoverForTargets({
        activity, attackMode: config.attackMode, targets, attacker, includeEmbeddedCover: true, scene: attacker.parent
    });
    for (const { target, result } of results) {
        const targetActor = target?.actor;
        if (!targetActor) continue;
        const cover = result?.cover ?? "none";
        void setCoverStatus(targetActor.uuid, cover);
        setAttackCoverBonus({
            config, message, targetActor, desiredBonus: result?.bonus ?? COVER.BONUS[cover], singleTarget: targets.length === 1
        });
        setCoverTarget(message, targetActor, cover, result);
    }
}

/**
 * Hook dnd5e.buildAttackRollConfig: the attack mode or the cover selection changed in the dialog.
 * @param {RollConfigurationDialog} app
 * @param {object} config  The roll being built.
 * @param {FormDataExtended} [formData]
 */
function onBuildAttackRollConfig(app, config, formData) {
    if (!rollAutomationEnabled()) return;
    const attackMode = formData?.get("attackMode");
    if ((attackMode != null) && (attackMode !== app.config.attackMode)) {
        app.config.attackMode = attackMode;
        foundry.utils.setProperty(app.message, COVER_TARGETS_PATH, []);
        onPreRollAttack(app.config, app, app.message);
        if (config.options && ("target" in app.config)) config.options.target = app.config.target;
        return;
    }

    const targets = app.message?.data?.system?.targets ?? [];
    for (const change of applyDialogCoverOverride(app, formData)) {
        setAttackCoverBonus({
            config: config.options, desiredBonus: change.resolvedBonus, message: app.message,
            singleTarget: targets.length === 1, targetActor: change.targetActor
        });
        if (change.resolvedBonus === null) app.config.target = null;
    }
}

/* -------------------------------------------- */
/*  Saving throws                               */
/* -------------------------------------------- */

/**
 * Hook dnd5e.buildSavingThrowRollConfig: the cover selection changed in the dialog.
 * @param {RollConfigurationDialog} app
 * @param {object} config
 * @param {FormDataExtended} [formData]
 */
function onBuildSavingThrowRollConfig(app, config, formData) {
    if (!rollAutomationEnabled()) return;
    for (const change of applyDialogCoverOverride(app, formData)) setSaveCoverBonus(config, change.resolvedBonus, change.resolvedCover);
}

/**
 * Hook dnd5e.postSavingThrowRollConfiguration: Total Cover stops a Dexterity saving throw.
 * @returns {false|void}
 */
function onPostSavingThrowRollConfiguration(rolls, config) {
    const totalCover = (config?.ability === "dex") && rolls?.some?.(roll => roll?.options?.[MODULE_ID]?.totalCover === true);
    if (!totalCover || !rollAutomationEnabled()) return;
    ui.notifications.info(_loc(COVER.HINT_KEYS.save.total));
    return false;
}

/**
 * Hook dnd5e.preRollSavingThrow: cover of the saving creature against the caster or the area's point of origin.
 * @param {object} config
 * @param {object} dialog
 * @param {object} message
 */
export function onPreRollSavingThrow(config, dialog, message) {
    if (!rollAutomationEnabled() || (config.ability !== "dex")) return;
    const actor = config.subject;
    if (!actor) return;
    const targetToken = getSpeakerToken(message?.data?.speaker ?? ChatMessage.getSpeaker({ actor }));
    if (!targetToken) return;

    const srcMsg = resolveSourceMessage(config, message);
    const activity = srcMsg?.getAssociatedActivity?.() ?? null;
    if (!activity) return;
    const sourceActor = srcMsg?.getAssociatedActor?.() ?? null;
    const source = getSpeakerToken(srcMsg?.speaker ?? (sourceActor ? ChatMessage.getSpeaker({ actor: sourceActor }) : null));
    const scene = source?.parent ?? targetToken.parent;

    const templateType = activity.target?.template?.type ?? "";
    if ((templateType === "wall") || (templateType === "ring")) return;
    const rangeUnits = activity.range?.units ?? "";
    const ignoreAoe = getSetting("ignoreAOECover");

    let attacker = source;
    let forceNoCover = Boolean(templateType)
        && ((ignoreAoe === "all") || ((ignoreAoe === "range") && !SELF_UNITS.has(rangeUnits)));
    forceNoCover ||= (activity.target?.affects?.type ?? "") === "space";
    if (!forceNoCover && templateType && !SELF_UNITS.has(rangeUnits)) {
        const origin = resolveAoEOrigin(activity, targetToken, source, scene);
        if (origin) attacker = origin;
        else forceNoCover = true;
    }

    let cover = "none";
    let result = null;
    if (!forceNoCover) {
        if (!attacker) return;
        result = getCover({ activity, attacker, includeEmbeddedCover: true, scene, target: targetToken });
        cover = result?.cover ?? "none";
    }
    void setCoverStatus(actor.uuid, cover);
    setSaveCoverBonus(config.rolls?.[0], forceNoCover ? 0 : COVER.BONUS[cover], cover);
    setCoverTarget(message, actor, cover, result);
}

/**
 * The point of origin of the placed area that contains the saving token, on the roll's scene.
 * @param {Activity} activity
 * @param {TokenDocument} targetToken
 * @param {TokenDocument|null} source
 * @param {Scene} scene
 * @returns {object|null}  A position with the caster's disposition.
 */
function resolveAoEOrigin(activity, targetToken, source, scene) {
    const itemUuid = activity.item?.uuid;
    const regions = (scene?.regions.contents ?? []).filter(r => {
        const flags = r.flags?.dnd5e;
        return flags && ((flags.activity === activity.uuid) || (itemUuid && (flags.item === itemUuid)));
    });
    const containing = regions.findLast(r => r.tokens.has(targetToken));
    if (!containing) return null;

    const shape = containing.shapes?.[0];
    const point = (ORIGIN_SHAPES.has(shape?.type) && Number.isFinite(shape.x) && Number.isFinite(shape.y))
        ? { x: shape.x, y: shape.y }
        : containing.bounds.center;
    const bottom = containing.elevation?.bottom;
    return {
        disposition: source?.disposition,
        elevation: Number.isFinite(bottom) ? bottom : (targetToken.elevation ?? 0),
        level: targetToken.level ?? null,
        x: point.x,
        y: point.y
    };
}

/**
 * The chat message a saving throw belongs to.
 * @param {object} config
 * @param {object} message
 * @returns {ChatMessage|null}
 */
function resolveSourceMessage(config, message) {
    const messageId = message?.data?.system?.origin
        ?? config?.event?.target?.closest?.("[data-message-id]")?.dataset.messageId;
    const base = messageId ? game.messages.get(messageId) : null;
    return base?.getOriginatingMessage?.() ?? base;
}
