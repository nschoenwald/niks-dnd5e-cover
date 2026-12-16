/**
 * Feature: Gridless Token Shape
 * Description: New tokens on gridless scenes get the chosen shape (rectangle or ellipse), which the cover engine uses
 *              for their space. Choosing a shape asks the GM whether to change the existing tokens too.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's canvas/token-shape)
 *
 * Changes from Simple Cover 5e: scenes without tokens to change send no update; the "Apply to Existing Tokens" button
 * of Simple Cover's settings menu is a question when the setting changes.
 */
import { LANG } from "../constants.js";
import { getSetting } from "../context.js";

/**
 * The token shape of the setting, or null for "No change".
 * @returns {number|null}
 */
function getDesiredTokenShape() {
    const mode = getSetting("gridlessTokenShape");
    if (mode === "square") return CONST.TOKEN_SHAPES.RECTANGLE_1;
    if (mode === "circle") return CONST.TOKEN_SHAPES.ELLIPSE_1;
    return null;
}

/**
 * Give the tokens of gridless scenes the chosen shape.
 * @param {object} [options]
 * @param {Scene|null} [options.scene=null]  One scene, or every gridless scene.
 * @returns {Promise<number>}  The number of changed tokens.
 */
export async function changeTokenShapes({ scene = null } = {}) {
    if (!game.user.isGM) return 0;
    const shape = getDesiredTokenShape();
    if (shape === null) return 0;
    let count = 0;
    for (const s of (scene ? [scene] : game.scenes)) {
        if (!s.grid?.isGridless) continue;
        const updates = s.tokens.filter(td => td.shape !== shape).map(td => ({ _id: td.id, shape }));
        if (!updates.length) continue;
        await s.updateEmbeddedDocuments("Token", updates);
        count += updates.length;
    }
    return count;
}

/**
 * Hook preCreateToken: the shape of a new token on a gridless scene.
 * @param {TokenDocument} td
 */
export function onPreCreateToken(td) {
    if (!td.parent?.grid?.isGridless) return;
    const shape = getDesiredTokenShape();
    if ((shape === null) || (td.shape === shape)) return;
    td.updateSource({ shape });
}

/**
 * onChange of the setting: offer to change the existing tokens (only the GM who changed it is asked).
 * @param {string} value
 * @param {object} options
 * @param {string} userId  The user who changed the setting.
 */
export async function onTokenShapeSettingChange(value, options, userId) {
    if ((userId !== game.user.id) || !game.user.isGM || (value === "none")) return;
    if (!game.scenes.some(s => s.grid?.isGridless)) return;
    const viewedIsGridless = Boolean(canvas?.scene?.grid?.isGridless);
    const choice = await foundry.applications.api.DialogV2.wait({
        window: { title: `${LANG}.Settings.GridlessTokenShape.ApplyTitle` },
        content: `<p>${_loc(`${LANG}.Settings.GridlessTokenShape.ApplyHint`)}</p>`,
        buttons: [
            ...(viewedIsGridless ? [{ action: "current", label: `${LANG}.Settings.GridlessTokenShape.ApplyCurrentScene` }] : []),
            { action: "all", label: `${LANG}.Settings.GridlessTokenShape.ApplyAllScenes`, default: !viewedIsGridless },
            { action: "none", label: "Cancel" }
        ],
        rejectClose: false
    });
    if (!choice || (choice === "none")) return;
    const count = await changeTokenShapes({ scene: (choice === "current") ? canvas.scene : null });
    ui.notifications.info(_loc(`${LANG}.Settings.GridlessTokenShape.ApplyUpdated`, { count }));
}
