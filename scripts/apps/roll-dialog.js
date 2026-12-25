/**
 * Feature: Cover Notes in Roll Dialogs
 * Description: A note per target in the attack and saving throw dialogs with the worked-out cover and a menu to
 *              change it for this roll (a row of buttons), plus notes other modules add through `api.setDialogNote`.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's roll-configuration-dialog)
 * @updated v14.1.2 (the note says when a feat, item or effect changed the cover; buttons instead of a menu)
 * @updated v14.3.0 (a changed selection only counts for the roll; automation.js sets the condition when it's made)
 * @updated v14.4.0 (notes can be added to an open dialog; secrets in notes only show to the GM)
 */
import { COVER, COVER_TARGETS_PATH, LANG } from "../constants.js";
import { MODULE_ID } from "../context.js";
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
        target.newCover = (selected === target.originalCover) ? null : selected;
        const resolvedCover = target.newCover ?? target.originalCover ?? "none";
        const targetActor = fromUuidSync(target.uuid);
        if (!targetActor) continue;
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
 * Why the cover differs from the scene's: "Half Cover on the scene, changed by Spell Sniper."
 * @param {object} target  Stored target with `sceneCover` and `sources`.
 * @returns {string}       HTML, or "" when no rule changed the cover.
 */
function explainSources(target) {
    if (!target.sources?.length || !COVER.KEYS.includes(target.sceneCover)) return "";
    const sources = game.i18n.getListFormatter().format(target.sources.map(s => foundry.utils.escapeHTML(String(s))));
    if (target.sceneCover === "none") return _loc(`${LANG}.CoverHint.ChangedFromNone`, { sources });
    return _loc(`${LANG}.CoverHint.ChangedBy`, { cover: _loc(COVER.LABEL[target.sceneCover]), sources });
}

/**
 * The cover buttons of a note: one radio button per cover level, with the condition's icon.
 * @param {string} selected  The selected cover level.
 * @returns {object[]}
 */
function getCoverChoices(selected) {
    return COVER.KEYS.map(value => ({
        checked: value === selected,
        img: COVER.IDS[value] ? (CONFIG.statusEffects.find(e => e.id === COVER.IDS[value])?.img ?? "") : "",
        label: _loc(COVER.SHORT_LABEL[value]),
        tooltip: _loc(COVER.LABEL[value]),
        value
    }));
}

/**
 * Enrich a note's hint and split its icon into an image path or icon classes.
 * @param {object} note
 * @returns {Promise<object>}
 */
async function prepareNote(note) {
    const icon = String(note?.icon ?? "");
    const isPath = icon.includes("/");
    const enriched = await foundry.applications.ux.TextEditor.enrichHTML(String(note?.hint ?? ""), { secrets: game.user.isGM });
    const content = document.createElement("template");
    content.innerHTML = enriched.trim();
    const single = (content.content.childElementCount === 1) && (content.content.firstElementChild?.tagName === "P");
    return {
        ...note,
        choices: COVER.KEYS.includes(note?.cover) ? getCoverChoices(note.cover) : null,
        iconPath: isPath ? icon : "",
        iconClass: isPath ? "" : icon,
        hint: single ? content.content.firstElementChild.innerHTML : enriched
    };
}

/**
 * A click on a cover button: set the note's field and let the dialog rebuild the roll, as a changed menu did.
 * @param {PointerEvent} event
 */
function onClickCoverChoice(event) {
    const button = event.target.closest("[data-ndc-cover]");
    const input = button?.parentElement.querySelector("input[type=hidden]");
    if (!input || (input.value === button.dataset.ndcCover)) return;
    input.value = button.dataset.ndcCover;
    for (const other of button.parentElement.querySelectorAll("[data-ndc-cover]")) {
        const active = other === button;
        other.classList.toggle("active", active);
        other.setAttribute("aria-pressed", String(active));
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Hook dnd5e.preRoll: create the note list before the dialog opens. The options of an open dialog are frozen, so
 * `api.setDialogNote` can only add to a list that already exists.
 * @param {object} config
 * @param {object} dialog  Dialog configuration.
 */
export function onPreRollDialogNotes(config, dialog) {
    dialog.options ??= {};
    dialog.options[MODULE_ID] ??= {};
    dialog.options[MODULE_ID].notes ??= [];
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
            const tokenName = foundry.utils.escapeHTML(getTargetName(target, systemTargets));
            notes.push(prepareNote({
                cover,
                hint: [_loc(COVER.HINT_KEYS[type][cover], { tokenName }), explainSources(target)].filterJoin(" "),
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
    const rendered = await foundry.applications.handlebars.renderTemplate(NOTE_TEMPLATE, { notes: prepared });
    html.querySelector(NOTES_SELECTOR)?.remove();
    const fieldset = foundry.utils.parseHTML(rendered);
    fieldset.addEventListener("click", onClickCoverChoice);
    configuration.after(fieldset);
    dialog.setPosition();
}
