/**
 * Feature: Wall Cover Override
 * Description: A Cover choice in the wall configuration: the wall gives No, Half, Three-Quarters or Total Cover
 *              instead of the Total Cover walls normally give (e.g. a portcullis that gives Three-Quarters Cover).
 *
 * @introduced v14.1.0
 *
 * Stored as `flags.niks-dnd5e-cover.cover` on the wall ("" or missing: default). The engine (evaluation.js) leaves
 * walls with a choice out of core's collision test and tests them on their own, through a boundary shape whose
 * `_includeEdge(a, b)` filters edges by their endpoints (`ClockwiseSweepPolygon#_testEdgeInclusion` calls it for
 * every boundary shape). Wall edges are built from the wall's `c` (`WallDocument#createEdge`), so the endpoints
 * identify the wall. A wall with a choice still has to block the type of "Walls That Give Cover", and an open door's
 * edge blocks nothing, so it gives no cover either.
 */
import { COVER, LANG } from "../constants.js";
import { MODULE_ID } from "../context.js";

/** Cover levels a wall can be set to, strongest first. */
export const WALL_COVER_LEVELS = Object.freeze(["total", "threeQuarters", "half", "none"]);

/** @type {WeakMap<Scene, Map<string, string>|null>} Cover choices by wall endpoints ("ax,ay,bx,by", both ways). */
const cache = new WeakMap();

/**
 * The cover choice of a wall, or null for the default.
 * @param {WallDocument} wall
 * @returns {string|null}
 */
export function getWallCover(wall) {
    const cover = wall?.flags?.[MODULE_ID]?.cover;
    return COVER.KEYS.includes(cover) ? cover : null;
}

/**
 * The walls of a scene with a cover choice, by endpoints; null when there are none.
 * @param {Scene} scene
 * @returns {Map<string, string>|null}
 */
export function getWallOverrides(scene) {
    if (!scene) return null;
    let overrides = cache.get(scene);
    if (overrides === undefined) {
        overrides = new Map();
        for (const wall of scene.walls) {
            const cover = getWallCover(wall);
            if (!cover) continue;
            const [ax, ay, bx, by] = wall.c;
            overrides.set(`${ax},${ay},${bx},${by}`, cover);
            overrides.set(`${bx},${by},${ax},${ay}`, cover);
        }
        if (!overrides.size) overrides = null;
        cache.set(scene, overrides);
    }
    return overrides;
}

/**
 * The cover choice of an edge, by its endpoints.
 * @param {Map<string, string>} overrides
 * @param {Point} a
 * @param {Point} b
 * @returns {string|undefined}
 */
export function edgeCover(overrides, a, b) {
    return overrides.get(`${a.x},${a.y},${b.x},${b.y}`);
}

/* -------------------------------------------- */

/**
 * Register the hooks. Called in `init`.
 */
export function initWallCover() {
    for (const hook of ["createWall", "updateWall", "deleteWall"]) {
        Hooks.on(hook, wall => cache.delete(wall.parent));
    }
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
