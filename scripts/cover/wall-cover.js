/**
 * Feature: Wall Cover Override
 * Description: A Cover choice in the wall configuration: the wall gives No, Half, Three-Quarters or Total Cover
 *              instead of the Total Cover walls normally give (e.g. a portcullis that gives Three-Quarters Cover).
 *
 * @introduced v14.1.0
 * @updated v14.3.0 (walls with the same endpoints no longer share one choice)
 *
 * Stored as `flags.niks-dnd5e-cover.cover` on the wall ("" or missing: default). The engine (evaluation.js) reads it
 * with the wall. A wall with a choice still has to block the type of "Walls That Give Cover", and an open door's edge
 * blocks nothing, so it gives no cover either.
 */
import { COVER, LANG } from "../constants.js";
import { MODULE_ID } from "../context.js";

/** Cover levels a wall can be set to, strongest first. */
const WALL_COVER_LEVELS = Object.freeze(["total", "threeQuarters", "half", "none"]);

/**
 * The cover choice of a wall, or null for the default.
 * @param {WallDocument} wall
 * @returns {string|null}
 */
export function getWallCover(wall) {
    const cover = wall?.flags?.[MODULE_ID]?.cover;
    return COVER.KEYS.includes(cover) ? cover : null;
}

/* -------------------------------------------- */

/**
 * Register the hooks. Called in `init`.
 */
export function initWallCover() {
    Hooks.on("renderWallConfig", onRenderWallConfig);
}

/**
 * Hook renderWallConfig: the Cover choice at the end of the Restrictions.
 * @param {WallConfig} app
 * @param {HTMLElement} element
 */
function onRenderWallConfig(app, element) {
    const name = `flags.${MODULE_ID}.cover`;
    if (element.querySelector(`[name="${name}"]`)) return;
    const fieldset = element.querySelector("[name=\"dir\"]")?.closest("fieldset");
    if (!fieldset) return;

    const { createFormGroup, createSelectInput } = foundry.applications.fields;
    const options = [
        { value: "", label: _loc(`${LANG}.WallCover.Default`) },
        ...WALL_COVER_LEVELS.toReversed().map(cover => ({
            value: cover,
            label: _loc(cover === "none" ? `${LANG}.WallCover.None` : COVER.LABEL[cover])
        }))
    ];
    const input = createSelectInput({ name, options, value: getWallCover(app.document) ?? "" });
    const group = createFormGroup({
        input,
        label: _loc(`${LANG}.WallCover.Label`),
        hint: _loc(`${LANG}.WallCover.Hint`),
        rootId: app.id
    });
    fieldset.append(group);
    app.setPosition();
}
