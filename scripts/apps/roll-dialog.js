/**
 * Feature: Cover Notes in Roll Dialogs
 * Description: A note per target in the attack and saving throw dialogs with the worked-out cover and a menu to
 *              change it for this roll, plus notes other modules add through `api.setDialogNote`.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's roll-configuration-dialog)
 *
 * Change from Simple Cover 5e: the cover condition is only sent to the GM when a target's selection changed, not for
 * every target on every change of the dialog.
 */
import { COVER, COVER_TARGETS_PATH } from "../constants.js";
import { MODULE_ID } from "../context.js";
import { setCoverStatus } from "../cover/status.js";
import { getHiddenNpcName } from "../integrations/modules.js";

const CONFIGURATION_SELECTOR = "[data-application-part=\"configuration\"]";
const NOTES_SELECTOR = "fieldset[data-ndc=\"dialog-notes\"]";
const NOTE_TEMPLATE = `modules/${MODULE_ID}/templates/dialog-note.hbs`;

/**
 * Apply the cover selections of the dialog.
 * @param {RollConfigurationDialog} app
 * @param {FormDataExtended} [formData]
 * @returns {{ targetActor: Actor, resolvedCover: string, resolvedBonus: number|null }[]}
 */
export function applyDialogCoverOverride(app, formData) {
    if (!formData?.object) return [];
    const targets = foundry.utils.getProperty(app.message, COVER_TARGETS_PATH) ?? [];
    if (!targets.length) return [];

    const prefix = `${MODULE_ID}.targets.`;
    const changes = [];
    for (const [path, selected] of Object.entries(formData.object)) {
        if (!path.startsWith(prefix) || !path.endsWith(".newCover") || !COVER.KEYS.includes(selected)) continue;
        const target = targets[Number(path.slice(prefix.length, -".newCover".length))];
        if (!target) continue;
        const before = target.newCover ?? target.originalCover ?? "none";
        target.newCover = (selected === target.originalCover) ? null : selected;
        const resolvedCover = target.newCover ?? target.originalCover ?? "none";
        const targetActor = fromUuidSync(target.uuid);
        if (!targetActor) continue;
        if (resolvedCover !== before) void setCoverStatus(targetActor.uuid, resolvedCover);
        changes.push({ resolvedBonus: COVER.BONUS[resolvedCover], resolvedCover, targetActor });
    }
    return changes;
}

/**
 * The name shown for a target: Hide NPC Names first, then the roll's own target name, then the actor's.
 * @param {object} target
 * @param {object[]} systemTargets
 * @returns {string}
 */
function getTargetName(target, systemTargets) {
    const actor = fromUuidSync(target.uuid);
    const hidden = actor ? getHiddenNpcName(actor) : null;
    if (hidden) return hidden;
    const systemTarget = systemTargets.find(t => (t.actor ?? t.uuid) === target.uuid);
    return systemTarget?.name ?? actor?.name ?? "???";
}

/**
 * Enrich a note's hint and split its icon into an image path or icon classes.
 * @param {object} note
 * @returns {Promise<object>}
 */
async function prepareNote(note) {
    const icon = String(note?.icon ?? "");
    const isPath = icon.includes("/");
    const enriched = await foundry.applications.ux.TextEditor.enrichHTML(String(note?.hint ?? ""), { secrets: true });
    const content = document.createElement("template");
    content.innerHTML = enriched.trim();
    const single = (content.content.childElementCount === 1) && (content.content.firstElementChild?.tagName === "P");
    return {
        ...note,
        iconPath: isPath ? icon : "",
        iconClass: isPath ? "" : icon,
        hint: single ? content.content.firstElementChild.innerHTML : enriched
    };
}

/**
 * Hook renderRollConfigurationDialog: insert the notes below the configuration part.
 * @param {RollConfigurationDialog} dialog
 * @param {HTMLElement} html
 */
export async function onRenderRollConfigurationDialog(dialog, html) {
    const notes = [];
    for (const note of dialog?.options?.[MODULE_ID]?.notes ?? []) {
        notes.push(prepareNote({ ...note, name: note?.name ?? `${MODULE_ID}.${note?.target ?? ""}.cover` }));
    }
    const type = dialog.message?.data?.type;
    const targets = foundry.utils.getProperty(dialog.message, COVER_TARGETS_PATH) ?? [];
    if (((type === "attack") || (type === "save")) && targets.length) {
        const systemTargets = dialog.message?.data?.system?.targets ?? [];
        targets.forEach((target, index) => {
            const cover = target.newCover ?? target.originalCover ?? "none";
            const statusId = COVER.IDS[cover];
            const tokenName = foundry.utils.escapeHTML(getTargetName(target, systemTargets));
            notes.push(prepareNote({
                cover,
                hint: _loc(COVER.HINT_KEYS[type][cover], { tokenName }),
                icon: statusId ? (CONFIG.statusEffects[statusId]?.img ?? "") : "",
                label: _loc(COVER.LABEL_PREFIX_KEY),
                name: `${MODULE_ID}.targets.${index}.newCover`
            }));
        });
    }

    const prepared = await Promise.all(notes);
    const existing = html.querySelector(NOTES_SELECTOR);
    existing?.remove();
    if (!prepared.length) {
        if (existing) dialog.setPosition();
        return;
    }
    const configuration = html.querySelector(CONFIGURATION_SELECTOR);
    if (!configuration) return;
    const rendered = await foundry.applications.handlebars.renderTemplate(NOTE_TEMPLATE, { notes: prepared, coverModes: COVER.LABEL });
    html.querySelector(NOTES_SELECTOR)?.remove();
    configuration.after(foundry.utils.parseHTML(rendered));
    dialog.setPosition();
}
