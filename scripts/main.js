/**
 * Nik's DnD5e Cover: entry point.
 *
 * - Registers the settings from the dashboard schema (`settings-schema.js`), all `config: false`: they're shown in
 *   the Cover tab of the dashboard of Nik's Foundry Tweaks.
 * - Registers this module with that dashboard (`niksTweaks.register`, fired once during core's `init`; the listener
 *   must exist before then, so it's added at the top level).
 * - In `init`: the GM query, the cover rules, the Cover Obstacle region behavior, the hooks and the API.
 * - In `ready`: the takeover of Simple Cover 5e's data (migration.js) and the `niksDnd5eCover.ready` hook.
 *
 * @introduced v14.0.0
 * @updated v14.1.0 (wall cover choice)
 * @updated v14.3.0 (shared cover cache)
 * @updated v14.4.0 (note list of roll dialogs)
 */
import { createApi } from "./api.js";
import { onRenderChatMessage } from "./apps/chat-message.js";
import CoverObstacleRegionBehaviorConfig from "./apps/region-behavior-config.js";
import { onPreRollDialogNotes, onRenderRollConfigurationDialog } from "./apps/roll-dialog.js";
import { clearCoverDebug } from "./canvas/debug.js";
import { initHover } from "./canvas/hover.js";
import { onPreCreateToken, onTokenShapeSettingChange } from "./canvas/token-shape.js";
import { COVER_OBSTACLE_TYPE, LANG } from "./constants.js";
import { MODULE_ID } from "./context.js";
import { initAutomation } from "./cover/automation.js";
import { initCoverCache, invalidateCover } from "./cover/cache.js";
import CoverObstacleRegionBehaviorType from "./cover/obstacle.js";
import { initCoverRules } from "./cover/rules.js";
import { initWallCover } from "./cover/wall-cover.js";
import { QUERY_NAME, clearCover, onSetCoverStatusQuery } from "./cover/status.js";
import { registerMigrationSettings, runMigration } from "./migration.js";
import { getSettingsSchema } from "./settings-schema.js";

/** Schema type → setting data type. */
const SETTING_TYPES = Object.freeze({ Boolean, Number, String, Select: String });

/** Extra onChange handlers by setting key (the settings cache is cleared by context.js). */
const ON_CHANGE = Object.freeze({
    gridlessTokenShape: onTokenShapeSettingChange
});

/** Settings of the cover engine and the hover label: cached results are dropped and the labels refreshed. */
const ENGINE_KEYS = new Set([
    "creatureCover", "ignoreFriendly", "proneCreatures", "wallCoverType", "filteredTargetPoints", "insetAttacker",
    "insetTarget", "insetOccluder", "gridlessDistanceMode", "hover", "clientEnableHover", "targetLabels",
    "hoverLabelPosition", "hoverLabelXOffset", "hoverLabelYOffset"
]);

/** Register every setting of the dashboard schema. */
function registerSettings() {
    const entries = getSettingsSchema().flatMap(tab => tab.sections.flatMap(section => section.settings));
    for (const entry of entries) {
        const data = {
            name: entry.name,
            hint: entry.hint,
            scope: entry.scope,
            config: false,
            type: SETTING_TYPES[entry.type],
            default: entry.default
        };
        if (entry.scope === "world") data.restricted = true;
        if (Array.isArray(entry.choices)) data.choices = Object.fromEntries(entry.choices.map(c => [c.value, c.label]));
        const onChange = ON_CHANGE[entry.key];
        const refresh = ENGINE_KEYS.has(entry.key);
        if (onChange || refresh) {
            data.onChange = (...args) => {
                if (refresh) invalidateCover();
                onChange?.(...args);
            };
        }
        game.settings.register(MODULE_ID, entry.key, data);
    }
    registerMigrationSettings();
}

/** The Cover Obstacle region behavior and its sheet. */
function registerRegionBehavior() {
    CONFIG.RegionBehavior.dataModels[COVER_OBSTACLE_TYPE] = CoverObstacleRegionBehaviorType;
    CONFIG.RegionBehavior.typeLabels[COVER_OBSTACLE_TYPE] = `${LANG}.RegionBehavior.CoverObstacle.label`;
    CONFIG.RegionBehavior.typeHints[COVER_OBSTACLE_TYPE] = `${LANG}.RegionBehavior.CoverObstacle.hint`;
    CONFIG.RegionBehavior.typeIcons[COVER_OBSTACLE_TYPE] = "fa-solid fa-shield-halved";
    const { DocumentSheetConfig } = foundry.applications.apps;
    DocumentSheetConfig.unregisterSheet(CONFIG.RegionBehavior.documentClass, "core",
        foundry.applications.sheets.RegionBehaviorConfig, { types: [COVER_OBSTACLE_TYPE] });
    DocumentSheetConfig.registerSheet(CONFIG.RegionBehavior.documentClass, MODULE_ID, CoverObstacleRegionBehaviorConfig, {
        label: `${LANG}.SheetClass.CoverObstacle`,
        makeDefault: true,
        types: [COVER_OBSTACLE_TYPE]
    });
}

/**
 * Hook getSceneControlButtons: "Remove Cover Effects" for the GM.
 * @param {object} controls
 */
function onGetSceneControlButtons(controls) {
    if (!game.user.isGM || !controls.tokens) return;
    controls.tokens.tools[MODULE_ID] = {
        button: true,
        icon: "fa-solid fa-shield-exclamation",
        name: MODULE_ID,
        onChange: () => clearCover(canvas.scene, { all: true }),
        order: Object.keys(controls.tokens.tools).length,
        title: `${LANG}.Controls.ClearCover.Title`
    };
}

Hooks.once("niksTweaks.register", (api) => {
    api.registerModule({
        id: MODULE_ID,
        title: "Nik's DnD5e Cover",
        badge: "Cover",
        docsUrl: "https://github.com/nschoenwald/niks-dnd5e-cover#"
    });
    api.registerSettings(MODULE_ID, getSettingsSchema());
});

Hooks.once("init", () => {
    registerSettings();
    CONFIG.queries[QUERY_NAME] = onSetCoverStatusQuery;
    initCoverRules();
    registerRegionBehavior();
    initCoverCache();
    initAutomation();
    initHover();
    initWallCover();
    Hooks.on("getSceneControlButtons", onGetSceneControlButtons);
    Hooks.on("preCreateToken", onPreCreateToken);
    Hooks.on("canvasReady", clearCoverDebug);
    Hooks.on("dnd5e.preRoll", onPreRollDialogNotes);
    Hooks.on("renderRollConfigurationDialog", onRenderRollConfigurationDialog);
    Hooks.on("dnd5e.renderChatMessage", onRenderChatMessage);
    game.modules.get(MODULE_ID).api = createApi();
});

Hooks.once("ready", async () => {
    Hooks.callAll("niksDnd5eCover.ready", game.modules.get(MODULE_ID).api);
    await runMigration();
});
