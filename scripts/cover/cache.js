/**
 * Feature: Cover Cache
 * Description: The engine's result per attacker and target, shared by the hover label, the rolls and the API, until
 *              something on a scene, an actor or a setting changes. Cover conditions, effects that give cover and the
 *              cover rules are applied on top of it each time (`api.js`), so they aren't part of the cached result.
 *
 * @introduced v14.3.0 (the hover label had a cache of its own)
 *
 * Everything the engine reads comes from documents, so any change of the documents below empties the cache. That is
 * broader than needed, but a result takes well under a millisecond for most pairs, while a missed change would give a
 * roll the wrong cover.
 */
import CoverEvaluation from "./evaluation.js";

/** Documents the engine reads, directly or through the actor's prepared data (statuses, size, hit points, flags). */
const DOCUMENTS = ["Token", "ActorDelta", "Actor", "Item", "ActiveEffect", "Wall", "Region", "RegionBehavior", "Level", "Combatant"];

/** Further hooks: movement, scene settings, effects that expire with time or turns, and drawing another scene. */
const HOOKS = ["moveToken", "updateScene", "updateCombat", "deleteCombat", "updateWorldTime", "canvasReady", "canvasTearDown"];

/** @type {Map<TokenDocument, Map<TokenDocument, { cover: string, bonus: number|null, los: object|null }>>} */
const results = new Map();

/** @type {Set<(hook: string|null, args: any[]) => void>} */
const listeners = new Set();

/**
 * Register the hooks. Called in `init`, before the features that listen to {@link onCoverInvalidated}.
 */
export function initCoverCache() {
    const hooks = DOCUMENTS.flatMap(name => [`create${name}`, `update${name}`, `delete${name}`]).concat(HOOKS);
    for (const hook of hooks) {
        Hooks.on(hook, (...args) => {
            invalidate(hook, args);
        });
    }
}

/**
 * Be told when cached results are dropped.
 * @param {(hook: string|null, args: any[]) => void} listener  Gets the hook and its arguments; null for a setting.
 */
export function onCoverInvalidated(listener) {
    listeners.add(listener);
}

/**
 * Drop every result: a setting of the engine changed.
 */
export function invalidateCover() {
    invalidate(null, []);
}

function invalidate(hook, args) {
    results.clear();
    for (const listener of listeners) listener(hook, args);
}

/**
 * The engine's result for a pair. Pairs of tokens are cached; positions (area origins) and debug runs are not.
 * @param {TokenDocument|object} attacker
 * @param {TokenDocument} target
 * @param {Scene} scene
 * @param {object} [options]
 * @param {boolean} [options.debug=false]
 * @returns {{ cover: string, bonus: number|null, los: object|null, debugSegments?: object[], debugTokenShapes?: object }}
 *   A copy the caller may change.
 */
export function evaluatePair(attacker, target, scene, { debug = false } = {}) {
    const cacheable = !debug && isSceneToken(attacker, scene) && isSceneToken(target, scene);
    const cached = cacheable ? results.get(attacker)?.get(target) : null;
    if (cached) return { ...cached };

    const evaluation = new CoverEvaluation(attacker, target, scene, { debug });
    const result = { ...evaluation.evaluateCover(), los: evaluation.los };
    if (cacheable) {
        let byTarget = results.get(attacker);
        if (!byTarget) results.set(attacker, byTarget = new Map());
        byTarget.set(target, result);
    }
    return { ...result };
}

/**
 * Whether a document is a token of the scene itself: a drag preview has the same id, but another position.
 */
function isSceneToken(doc, scene) {
    return Boolean(doc?.id) && (scene.tokens.get(doc.id) === doc);
}
