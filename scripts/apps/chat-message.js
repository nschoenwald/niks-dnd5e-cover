/**
 * Feature: Cover Change Indicators
 * Description: For the GM, a warning icon on attack targets and saving throw totals whose cover was changed in the
 *              roll dialog, with the original and the chosen cover in its tooltip. Also on dnd5e's save summaries
 *              inside the usage card.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's chat-message)
 */
import { COVER, LANG, LEGACY_ID } from "../constants.js";
import { MODULE_ID, getSetting } from "../context.js";

const SUMMARY_SELECTOR = ".card-summary[data-message-id]";
const ICON_CLASS = "ndc-cover-change";

/**
 * @param {object} target  Stored target with `originalCover` and `newCover`.
 * @returns {HTMLElement}
 */
function buildIcon(target) {
    const original = _loc(COVER.LABEL[target.originalCover]);
    const chosen = _loc(COVER.LABEL[target.newCover]);
    const label = _loc(`${LANG}.CoverHint.CoverModeChanged`);
    const escape = foundry.utils.escapeHTML;
    const icon = document.createElement("i");
    icon.classList.add("fa-solid", "fa-triangle-exclamation", ICON_CLASS);
    icon.dataset.tooltipClass = "dnd5e2 dnd5e-tooltip";
    icon.dataset.tooltipHtml = `<i class="fa-solid fa-triangle-exclamation"></i> <strong>${escape(label)}</strong><br>`
        + `${escape(original)} &rarr; ${escape(chosen)}`;
    icon.setAttribute("aria-label", `${label}: ${original} -> ${chosen}`);
    return icon;
}

/**
 * @param {ChatMessage} message
 * @returns {object[]}  Targets whose cover was changed in the dialog.
 */
function getChangedTargets(message) {
    // Messages rolled with Simple Cover 5e keep their indicators
    const targets = message.flags?.[MODULE_ID]?.targets ?? message.flags?.[LEGACY_ID]?.targets ?? [];
    return (Array.isArray(targets) ? targets : [])
        .filter(t => (t.newCover != null) && (t.newCover !== t.originalCover));
}

/**
 * @param {ChatMessage} message
 * @param {HTMLElement} container  The message's own card, or a summary of it inside another card.
 */
function decorate(message, container) {
    const changed = getChangedTargets(message);
    if (!changed.length) return;
    if (message.type === "attack") {
        const byUuid = new Map(changed.map(t => [t.uuid, t]));
        const actorByToken = new Map((message.system?.targets ?? []).map(t => [t.token, t.actor]));
        for (const pill of container.querySelectorAll("target-pill")) {
            const target = (pill.targets ?? []).map(tokenUuid => byUuid.get(actorByToken.get(tokenUuid))).find(t => t);
            if (!target) continue;
            const icon = buildIcon(target);
            icon.style.order = "1";
            pill.append(icon);
        }
        return;
    }
    if (message.type !== "save") return;
    const icon = buildIcon(changed[0]);
    const namePill = container.querySelector("ul.pills.unlist > li.pill.target");
    if (namePill) namePill.append(icon);
    else container.querySelector(".dice-roll")?.after(icon);
}

/**
 * Hook dnd5e.renderChatMessage.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
export function onRenderChatMessage(message, html) {
    if (!game.user.isGM) return;
    html.querySelectorAll(`.${ICON_CLASS}`).forEach(el => el.remove());
    if (!getSetting("enableCoverAutomation") || !getSetting("coverHintsGmMessage")) return;
    if (!html.hidden) decorate(message, html);
    for (const summary of html.querySelectorAll(SUMMARY_SELECTOR)) {
        const summaryMessage = game.messages.get(summary.dataset.messageId);
        if (summaryMessage) decorate(summaryMessage, summary);
    }
}
