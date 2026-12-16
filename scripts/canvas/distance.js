/**
 * Feature: Token Distance
 * Description: The shortest 3D distance between two tokens in scene units, with Foundry's grid measurement
 *              (including the diagonal rule) and an edge-to-edge mode for gridless scenes.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's getTokenTokenDistance)
 *
 * Change from Simple Cover 5e: on square grids only the point pairs that can be closest are measured. A grid
 * distance never shrinks when the horizontal or vertical offset grows, so only pairs whose offsets no other pair
 * beats on both axes can be the shortest. Simple Cover measured every pair (256 paths for two Gargantuan creatures).
 */
import { getSetting } from "../context.js";
import { getCreatureHeight, getTokenExternalRadius } from "../utils/tokens.js";

/**
 * @param {Token|TokenDocument|object} sourceToken  Token, token document, or a position (AoE origin).
 * @param {Token|TokenDocument|object} targetToken
 * @returns {number|null}  The distance in scene units, or null for invalid input.
 */
export function getTokenTokenDistance(sourceToken, targetToken) {
    const sourceDoc = sourceToken?.document ?? sourceToken;
    const targetDoc = targetToken?.document ?? targetToken;
    if (!sourceDoc || !targetDoc) return null;
    const scene = sourceDoc.parent ?? targetDoc.parent;
    if (!scene) return null;
    const grid = scene.grid;

    const sourceBottom = sourceDoc.elevation ?? 0;
    const sourceTop = sourceBottom + getCreatureHeight(sourceDoc);
    const targetBottom = targetDoc.elevation ?? 0;
    const targetTop = targetBottom + getCreatureHeight(targetDoc);
    let sourceElevation;
    let targetElevation;
    if ((sourceBottom <= targetTop) && (targetBottom <= sourceTop)) {
        sourceElevation = targetElevation = Math.max(sourceBottom, targetBottom);
    } else if (sourceBottom > targetTop) {
        sourceElevation = sourceBottom;
        targetElevation = targetTop;
    } else {
        sourceElevation = sourceTop;
        targetElevation = targetBottom;
    }

    let minDistance = Infinity;
    if (grid.isGridless && (getSetting("gridlessDistanceMode") === "edgeEdge")) {
        const distancePixels = scene.dimensions?.distancePixels ?? 1;
        const adjust = ((getTokenExternalRadius(sourceDoc) ?? 0) + (getTokenExternalRadius(targetDoc) ?? 0)) / distancePixels;
        const sourceCenter = sourceDoc.getCenterPoint?.() ?? { x: sourceDoc.x, y: sourceDoc.y };
        const targetCenter = targetDoc.getCenterPoint?.() ?? { x: targetDoc.x, y: targetDoc.y };
        const horizontal = grid.measurePath([sourceCenter, targetCenter]).cost;
        minDistance = Math.hypot(Math.max(0, horizontal - adjust), sourceElevation - targetElevation);
    } else {
        const sources = (sourceDoc.getContainmentTestPoints?.() ?? [{ x: sourceDoc.x, y: sourceDoc.y }])
            .map(p => ({ x: p.x, y: p.y, elevation: sourceElevation }));
        const targets = (targetDoc.getContainmentTestPoints?.() ?? [{ x: targetDoc.x, y: targetDoc.y }])
            .map(p => ({ x: p.x, y: p.y, elevation: targetElevation }));
        for (const [s, t] of candidatePairs(sources, targets, grid.isSquare)) {
            const cost = grid.measurePath([s, t]).cost;
            if (cost < minDistance) minDistance = cost;
        }
    }
    return (minDistance === Infinity) ? 0 : Math.max(0, minDistance.toNearest(0.01));
}

/**
 * The point pairs worth measuring: all of them, or on square grids only the pairs whose horizontal and vertical
 * offsets no other pair beats on both axes.
 * @param {object[]} sources
 * @param {object[]} targets
 * @param {boolean} square
 * @returns {Array<[object, object]>}
 */
function candidatePairs(sources, targets, square) {
    const pairs = [];
    for (const s of sources) {
        for (const t of targets) pairs.push({ s, t, dx: Math.abs(s.x - t.x), dy: Math.abs(s.y - t.y) });
    }
    if (!square || (pairs.length <= 2)) return pairs.map(p => [p.s, p.t]);
    pairs.sort((a, b) => (a.dx - b.dx) || (a.dy - b.dy));
    const front = [];
    let bestDy = Infinity;
    for (const p of pairs) {
        if (p.dy >= bestDy) continue;
        bestDy = p.dy;
        front.push([p.s, p.t]);
    }
    return front;
}
