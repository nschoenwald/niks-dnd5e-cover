/**
 * Feature: Hover Label
 * Description: With one owned token selected, hovering another token shows its cover against the selected token and
 *              the distance between them, in a label styled like the ruler's. Targeted tokens can keep the label.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's canvas/hover)
 * @updated v14.1.1 (the label is only rebuilt when its content or place changes)
 * @updated v14.1.3 (`data-ndc-cover` on the label: the cover level, for Armor Class on Hover)
 *
 * The label is a `.waypoint-label.hover-distance-label` in `#hud #measurement`, positioned with `--position-x`,
 * `--position-y`, `--transformX`, `--transformY` and `--ui-scale`, 16px (× UI scale) from the token, with the cover
 * icon as `span.img`. Nik's DnD5e Tweaks' Armor Class on Hover finds it by these classes, moves the cover icon into
 * its AC label and places itself next to it when `hoverLabelPosition` is on the same side: keep them.
 *
 * Changes from Simple Cover 5e:
 * - The label is built directly, not from core's template: no async render, no stale labels from overlapping hovers.
 * - Results are cached per attacker/target pair until a token, wall, region or actor changes.
 * - Labels refresh when any token moves, a door opens or closes, or a token's conditions change (Simple Cover only
 *   refreshed when the selected or a targeted token moved).
 */
import { COVER } from "../constants.js";
import { getSetting } from "../context.js";
import { getCover } from "../api.js";
import { getTokenTokenDistance } from "./distance.js";

/** Space between the token's edge and the label, in pixels × UI scale (Armor Class on Hover relies on it). */
const TOKEN_GAP = 16;

/** @type {Map<string, HTMLElement>} Labels by token id. */
const labels = new Map();

/** @type {Map<string, { cover: string, distance: number|null }>} Results by "attacker|target". */
const cache = new Map();

const refreshAllDebounced = foundry.utils.debounce(() => refreshTargetLabels(), 50);

/**
 * Whether the hover label is on for this user, and its mode.
 * @returns {"off"|"coverOnly"|"coverAndDistance"}
 */
function hoverMode() {
    const mode = getSetting("hover");
    if ((mode === "off") || !getSetting("clientEnableHover")) return "off";
    return mode;
}

/**
 * Forget every cached result and refresh the labels.
 */
export function invalidateHover() {
    cache.clear();
    if (labels.size || canvas?.tokens?.hover) refreshAllDebounced();
}

/* -------------------------------------------- */

/**
 * Register the hooks. Called in `init`.
 */
export function initHover() {
    Hooks.on("hoverToken", token => refreshTokenLabel(token));
    Hooks.on("targetToken", (user, token) => {
        if (user.isSelf) refreshTokenLabel(token);
    });
    Hooks.on("controlToken", () => refreshAllDebounced());
    Hooks.on("refreshToken", (token, flags) => {
        const label = labels.get(token.id);
        if (flags.refreshVisibility && label) setVisible(label, token.visible);
    });
    Hooks.on("moveToken", async (document, movement) => {
        cache.clear();
        if (!labels.size && !canvas?.tokens?.hover) return;
        await movement?.animation?.ended;
        refreshAllDebounced();
    });
    Hooks.on("deleteToken", td => {
        removeLabel(td.id);
        invalidateHover();
    });
    for (const hook of ["createToken", "createWall", "deleteWall", "createRegion", "updateRegion", "deleteRegion",
        "createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior", "createActiveEffect",
        "deleteActiveEffect"]) {
        Hooks.on(hook, () => invalidateHover());
    }
    Hooks.on("updateWall", () => invalidateHover());
    Hooks.on("updateToken", (td, changes) => {
        if (["hidden", "width", "height", "shape", "depth", "level"].some(k => k in changes)) invalidateHover();
    });
    Hooks.on("updateActor", (actor, changes) => {
        if (foundry.utils.hasProperty(changes, "system.attributes.hp") || ("statuses" in changes)) invalidateHover();
    });
    Hooks.on("canvasTearDown", () => {
        for (const label of labels.values()) label.remove();
        labels.clear();
        cache.clear();
    });
}

/* -------------------------------------------- */

/**
 * Refresh the labels of the targeted tokens and of the hovered token.
 */
export function refreshTargetLabels() {
    const tokens = new Set(game.user.targets);
    const hovered = canvas?.tokens?.hover;
    if (hovered) tokens.add(hovered);
    for (const id of labels.keys()) {
        const token = canvas?.tokens?.get(id);
        if (token) tokens.add(token);
        else removeLabel(id);
    }
    for (const token of tokens) refreshTokenLabel(token);
}

/**
 * The token a label is measured from: the single controlled token the user owns, if `token` carries a label.
 * @param {Token} token
 * @returns {Token|null}
 */
function getLabelSource(token) {
    const targeted = getSetting("targetLabels") && game.user.targets.has(token);
    if ((!token.hover && !targeted) || !token.visible) return null;
    const controlled = canvas?.tokens?.controlled ?? [];
    if (controlled.length !== 1) return null;
    const source = controlled[0];
    return ((source.document.isOwner || game.user.isGM) && (source !== token)) ? source : null;
}

/**
 * Cover and distance of a pair, cached.
 * @param {Token} source
 * @param {Token} token
 * @param {string} mode
 * @returns {{ cover: string, distance: number|null }}
 */
function measure(source, token, mode) {
    const key = `${source.id}|${token.id}`;
    let entry = cache.get(key);
    if (!entry) {
        const result = getCover({ attacker: source, target: token, scene: token.scene, debug: false, includeEmbeddedCover: true });
        entry = { cover: result?.cover ?? "none", distance: undefined };
        cache.set(key, entry);
    }
    if ((mode === "coverAndDistance") && (entry.distance === undefined)) {
        entry.distance = getTokenTokenDistance(source.document, token.document);
    }
    return entry;
}

/**
 * Show, refresh or remove the label of one token.
 * @param {Token} token
 */
function refreshTokenLabel(token) {
    if (!token) return;
    const mode = hoverMode();
    const source = (mode === "off") ? null : getLabelSource(token);
    if (!source) return removeLabel(token.id);

    const { cover, distance } = measure(source, token, mode);
    const showCover = cover !== "none";
    const showDistance = (mode === "coverAndDistance") && Number.isFinite(distance);
    const hud = document.querySelector("#hud #measurement");
    if ((!showCover && !showDistance) || !hud) return removeLabel(token.id);

    // Rebuild only when the content or place changed: Armor Class on Hover takes the cover icon out of the label and
    // lays itself out again whenever a label comes or goes
    const distanceText = showDistance
        ? `${distance.toLocaleString(game.i18n.lang)} ${token.scene?.grid?.units ?? ""}`.trim() : "";
    const place = layout(token);
    const key = JSON.stringify([showCover ? cover : "", distanceText, place]);
    const existing = labels.get(token.id);
    if (existing?.isConnected && (existing.dataset.ndcKey === key)) return setVisible(existing, token.visible);

    const label = document.createElement("div");
    label.classList.add("waypoint-label", "hover-distance-label", "ndc-hover-label");
    label.dataset.ndcKey = key;
    // The cover level, for other modules: Armor Class on Hover shows the AC as "base+bonus" from it
    label.dataset.ndcCover = cover;
    if (showDistance) {
        const icon = document.createElement("i");
        icon.className = "icon fa-solid fa-ruler";
        const total = document.createElement("span");
        total.className = "total-measurement";
        total.textContent = distanceText;
        label.append(icon, total);
    }
    if (showCover) {
        const img = document.createElement("span");
        img.className = "img";
        img.style.backgroundImage = `url("${CONFIG.statusEffects[COVER.IDS[cover]]?.img ?? ""}")`;
        label.append(img);
    }
    position(label, place);
    setVisible(label, token.visible);
    removeLabel(token.id);
    hud.append(label);
    labels.set(token.id, label);
}

/**
 * Where a token's label goes.
 * @param {Token} token
 * @returns {{ x: number, y: number, transformY: string, uiScale: number }}
 */
function layout(token) {
    const uiScale = canvas.dimensions.uiScale;
    const center = token.center ?? { x: token.x, y: token.y };
    let y;
    let transformY;
    switch (getSetting("hoverLabelPosition")) {
        case "on":
            y = center.y;
            transformY = "-50%";
            break;
        case "below":
            y = center.y + (token.h * 0.5) + (TOKEN_GAP * uiScale);
            transformY = "0%";
            break;
        default:
            y = center.y - (token.h * 0.5) - (TOKEN_GAP * uiScale);
            transformY = "-100%";
    }
    const x = center.x + (Number(getSetting("hoverLabelXOffset")) || 0);
    y += Number(getSetting("hoverLabelYOffset")) || 0;
    return { x, y, transformY, uiScale };
}

/**
 * Place a label.
 * @param {HTMLElement} label
 * @param {{ x: number, y: number, transformY: string, uiScale: number }} place
 */
function position(label, { x, y, transformY, uiScale }) {
    label.style.setProperty("--transformX", "-50%");
    label.style.setProperty("--transformY", transformY);
    label.style.setProperty("--position-x", `${x}px`);
    label.style.setProperty("--position-y", `${y}px`);
    label.style.setProperty("--ui-scale", uiScale);
}

/**
 * Show or hide a label with its token. A label Armor Class on Hover hid (it took the only content, the cover icon,
 * and flagged it `data-nd5t-hidden`) stays hidden.
 * @param {HTMLElement} label
 * @param {boolean} visible
 */
function setVisible(label, visible) {
    label.classList.toggle("hidden", !visible || (label.dataset.nd5tHidden === "true"));
}

/**
 * @param {string} tokenId
 */
function removeLabel(tokenId) {
    labels.get(tokenId)?.remove();
    labels.delete(tokenId);
}
