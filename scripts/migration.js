/**
 * One-time takeover of Simple Cover 5e's data, run in `ready`.
 *
 * World (active GM, `migrationVersion`):
 * 1. Settings: every world setting Simple Cover stored is copied to the same key here, unless this module already
 *    stored one. Library Mode becomes Cover Automation (inverted); its older keys (IgnoreAllAOE, IgnoreDistanceAOE,
 *    creaturesHalfCoverOnly) are read too.
 * 2. Cover Obstacle region behaviors (`simplecover5e.coverObstacle`) in every scene are recreated as this module's
 *    type, with the same settings, and the old ones deleted.
 * 3. Active Effect changes of type `simplecover5e.increaseOwnCover` / `reduceTargetCover` on world actors, their items,
 *    world items, and unlinked tokens' own effects are switched to this module's types.
 * Each user (`userMigrationVersion`): the user's own hover label settings.
 *
 * Nothing runs while Simple Cover 5e is active (the two conflict); the GM gets a warning instead. A failing step
 * leaves the version unchanged, so the next start retries. Deprecated cover flags need no migration: the rules read
 * both flag scopes. Old chat messages keep their indicators (chat-message.js reads both scopes).
 *
 * @introduced v14.0.0
 */
import { COVER_OBSTACLE_TYPE, LEGACY_COVER_OBSTACLE_TYPE, LEGACY_ID, RULE_TYPES, SHIM_FLAGS } from "./constants.js";
import { MODULE_ID, log } from "./context.js";

/** Current migration version. */
export const MIGRATION_VERSION = 1;

/** World settings copied under the same key. */
const WORLD_KEYS = [
    "coverRemovalScope", "onlyInCombat", "rmvCovCombat", "rmvCovMovement", "coverHints", "coverHintsGmMessage",
    "creatureCover", "wallCoverType", "ignoreAOECover", "ignoreFriendly", "proneCreatures", "hover",
    "gridlessDistanceMode", "gridlessTokenShape", "debugCover", "insetAttacker", "insetTarget", "insetOccluder",
    "filteredTargetPoints"
];

/** User settings copied under the same key. */
const USER_KEYS = ["targetLabels", "hoverLabelPosition", "hoverLabelXOffset", "hoverLabelYOffset"];

/**
 * Register the internal settings. Called in `init`.
 */
export function registerMigrationSettings() {
    game.settings.register(MODULE_ID, "migrationVersion", { scope: "world", config: false, type: Number, default: 0 });
    game.settings.register(MODULE_ID, "userMigrationVersion", { scope: "user", config: false, type: Number, default: 0 });
}

/**
 * Run the pending migrations. Called in `ready`.
 */
export async function runMigration() {
    if (game.modules.get(LEGACY_ID)?.active) {
        if (game.user.isGM) {
            ui.notifications.warn("Nik's DnD5e Cover replaces Simple Cover 5e: turn Simple Cover 5e off. Its settings, regions and effects are taken over then.", { permanent: true });
        }
        return;
    }
    await migrateUser();
    if (game.users.activeGM?.isSelf) await migrateWorld();
    if (game.user.isGM) warnLegacyFlags();
}

/* -------------------------------------------- */

/**
 * The stored value of a setting, or undefined.
 * @param {string} id      Full setting id.
 * @param {string|null} [userId]
 * @returns {*}
 */
function readStored(id, userId = null) {
    const doc = game.settings.storage.get("world").getSetting(id, userId);
    if (!doc) return undefined;
    try {
        return JSON.parse(doc.value);
    } catch {
        return undefined;
    }
}

/**
 * @param {string} key
 * @param {string|null} [userId]
 * @returns {boolean}  Whether this module already stored the setting.
 */
function hasOwn(key, userId = null) {
    return readStored(`${MODULE_ID}.${key}`, userId) !== undefined;
}

async function migrateUser() {
    if (game.settings.get(MODULE_ID, "userMigrationVersion") >= MIGRATION_VERSION) return;
    for (const key of USER_KEYS) {
        const value = readStored(`${LEGACY_ID}.${key}`, game.user.id);
        if ((value === undefined) || hasOwn(key, game.user.id)) continue;
        await game.settings.set(MODULE_ID, key, value);
    }
    await game.settings.set(MODULE_ID, "userMigrationVersion", MIGRATION_VERSION);
}

async function migrateWorld() {
    if (game.settings.get(MODULE_ID, "migrationVersion") >= MIGRATION_VERSION) return;
    try {
        await migrateSettings();
        const behaviors = await migrateRegionBehaviors();
        const effects = await migrateEffectChanges();
        await game.settings.set(MODULE_ID, "migrationVersion", MIGRATION_VERSION);
        log(`Migration ${MIGRATION_VERSION} done: ${behaviors} Cover Obstacle behaviors, ${effects} effects taken over from Simple Cover 5e.`);
    } catch (err) {
        log("Migration from Simple Cover 5e failed, retried at the next start", err);
    }
}

async function migrateSettings() {
    for (const key of WORLD_KEYS) {
        const value = readStored(`${LEGACY_ID}.${key}`);
        if ((value === undefined) || hasOwn(key)) continue;
        await game.settings.set(MODULE_ID, key, value);
    }
    if (!hasOwn("enableCoverAutomation")) {
        const libraryMode = readStored(`${LEGACY_ID}.libraryMode`);
        if (libraryMode !== undefined) await game.settings.set(MODULE_ID, "enableCoverAutomation", !libraryMode);
    }
    if (!hasOwn("ignoreAOECover") && (readStored(`${LEGACY_ID}.ignoreAOECover`) === undefined)) {
        if (readStored(`${LEGACY_ID}.IgnoreAllAOE`)) await game.settings.set(MODULE_ID, "ignoreAOECover", "all");
        else if (readStored(`${LEGACY_ID}.IgnoreDistanceAOE`)) await game.settings.set(MODULE_ID, "ignoreAOECover", "range");
    }
    if (!hasOwn("creatureCover") && (readStored(`${LEGACY_ID}.creatureCover`) === undefined)
        && readStored(`${LEGACY_ID}.creaturesHalfCoverOnly`)) {
        await game.settings.set(MODULE_ID, "creatureCover", "half");
    }
}

/**
 * @returns {Promise<number>}  Number of recreated behaviors.
 */
async function migrateRegionBehaviors() {
    let count = 0;
    for (const scene of game.scenes) {
        for (const region of scene.regions) {
            const legacy = region.behaviors.filter(b => b.type === LEGACY_COVER_OBSTACLE_TYPE);
            if (!legacy.length) continue;
            const data = legacy.map(b => ({
                name: b.name,
                type: COVER_OBSTACLE_TYPE,
                disabled: b.disabled,
                system: foundry.utils.deepClone(b._source.system ?? {})
            }));
            await region.createEmbeddedDocuments("RegionBehavior", data);
            await region.deleteEmbeddedDocuments("RegionBehavior", legacy.map(b => b.id));
            count += legacy.length;
        }
    }
    return count;
}

/**
 * @returns {Promise<number>}  Number of updated effects.
 */
async function migrateEffectChanges() {
    const legacyTypes = new Map(RULE_TYPES.map(t => [`${LEGACY_ID}.${t}`, `${MODULE_ID}.${t}`]));
    let count = 0;

    /** Update the effects of one parent whose changes use the old types. */
    const migrateParent = async (parent) => {
        const updates = [];
        for (const effect of parent.effects ?? []) {
            const changes = effect._source.system?.changes;
            if (!Array.isArray(changes) || !changes.some(c => legacyTypes.has(c.type))) continue;
            updates.push({
                _id: effect.id,
                "system.changes": changes.map(c => (legacyTypes.has(c.type) ? { ...c, type: legacyTypes.get(c.type) } : c))
            });
        }
        if (!updates.length) return;
        await parent.updateEmbeddedDocuments("ActiveEffect", updates);
        count += updates.length;
    };
    const migrateActor = async (actor) => {
        if (!actor) return;
        await migrateParent(actor);
        for (const item of actor.items) await migrateParent(item);
    };

    for (const actor of game.actors) await migrateActor(actor);
    for (const item of game.items) await migrateParent(item);
    for (const scene of game.scenes) {
        for (const token of scene.tokens) {
            if (!token.actorLink && (token.delta?.effects?.size || token.delta?.items?.size)) await migrateActor(token.actor);
        }
    }
    return count;
}

/**
 * Tell the GM which actors still use the deprecated cover flags.
 */
function warnLegacyFlags() {
    const names = game.actors
        .filter(actor => Object.keys(SHIM_FLAGS).some(name => actor.flags?.[MODULE_ID]?.[name] ?? actor.flags?.[LEGACY_ID]?.[name]))
        .map(actor => actor.name);
    if (!names.length) return;
    ui.notifications.warn(_loc("SIMPLE_COVER_5E.Rules.LegacyRules", { names: names.join(", ") }), { permanent: true });
}
