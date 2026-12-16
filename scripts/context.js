/**
 * This module's context: id, logging and cached setting helpers.
 * `utils/create-context.js` is a copy of the one in Nik's DnD5e Tweaks / Nik's Foundry Tweaks.
 *
 * @introduced v14.0.0
 */
import { createContext } from "./utils/create-context.js";

export const {
    MODULE_ID,
    log,
    debug,
    getSetting,
    isFeatureActive,
    clearSettingsCache
} = createContext({
    moduleId: "niks-dnd5e-cover",
    label: "Nik's DnD5e Cover",
    // One Debug Mode for all Nik's Tweaks modules, in Nik's Foundry Tweaks
    debugNamespace: "niks-foundry-tweaks"
});
