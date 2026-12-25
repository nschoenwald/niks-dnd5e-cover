/**
 * Feature: Cover Engine
 * Description: Cover and line of sight of a target against an attacker on one scene, DMG-style. Collects what the
 *              rating needs from the scene (corners, walls, creatures, Cover Obstacle regions, settings) as plain
 *              data; `geometry.js` works out the cover from it.
 *
 * @introduced v14.0.0 (rewrite of Simple Cover 5e 2.3.1's CoverEvaluation)
 * @updated v14.1.0 (walls with a cover choice give that cover, see wall-cover.js)
 * @updated v14.3.0 (the math moved to geometry.js; walls are read once per evaluation instead of testing every probe
 *          with core's collision test)
 * @updated v14.4.0 (Cover Obstacle regions only count on the Levels of attacker and target and those between)
 *
 * Walls: the edges in the box around attacker and target are read from the Levels of both. Heights of Nik's Wall
 * Height come with them. Core's own collision test (`blocks`) is only used where the edges don't tell everything:
 * a module that changes core's test is active (see `changesWallCollision`), or a sight line can leave the scene
 * rectangle, whose border blocks sight. Surfaces are tested per probe, when the Levels have any.
 *
 * Changes from Simple Cover 5e:
 * - Only creatures and regions inside the box around attacker and target are tested.
 * - Each token's corners are constrained to its space with one sweep polygon per token and evaluation. Core's
 *   `_constrainTestPoints` built a new sweep for every sample of a token (16 for a Gargantuan creature).
 * - Total cover from walls drops to three-quarters when the attacker can see the target, unless one of the best
 *   corner's lines is totally blocked by a creature or region. Simple Cover skipped the drop when any probe of any
 *   line anywhere in the evaluation hit a creature or region with total cover.
 * - Nothing to evaluate gives no cover instead of three-quarters.
 */
import { COVER, COVER_OBSTACLE_TYPE } from "../constants.js";
import { getSetting } from "../context.js";
import { changesWallCollision, getRiderIds, getWallHeightBounds, getWallHeightRange, ignoresWalls } from "../integrations/modules.js";
import { polygonContains, levelSplitAt, rateCover, spannedLevels, testLineOfSight } from "./geometry.js";
import { getWallCover } from "./wall-cover.js";
import {
    applyProneMode, getCreatureHeight, getTokenExternalRadius, isBlockingCreatureToken, isEllipse
} from "../utils/tokens.js";

/**
 * @typedef {import("../utils/tokens.js").Position} Position
 * @typedef {import("./geometry.js").CoverLevel} CoverLevel
 * @typedef {import("./geometry.js").CoverInput} CoverInput
 * @typedef {import("./geometry.js").PrismData} PrismData
 * @typedef {import("./geometry.js").ObstacleData} ObstacleData
 * @typedef {import("./geometry.js").WallData} WallData
 * @typedef {{ hasLOS: boolean, targetLosPoints: { x: number, y: number, blocked: boolean }[] }} LosResult
 * @typedef {{ cover: CoverLevel, bonus: number|null, debugTokenShapes?: object, debugSegments?: object[] }} CoverResult
 */

export default class CoverEvaluation {

    /** @type {TokenDocument|Position} */
    #attacker;

    /** @type {TokenDocument} */
    #target;

    /** @type {Scene} */
    #scene;

    /** @type {object} Settings, read once per evaluation. */
    #settings;

    /** @type {number} Elevation of the attacker's vision origin (prone mode applied). */
    #attackerVisionElevation;

    /** @type {number} Height of the target in grid units (prone mode applied). */
    #targetHeight;

    /** @type {number} Elevation of the target's bottom, or of its vision origin without a height. */
    #targetBottom;

    /** @type {Map<string, object|null>} Per token: the sweep polygon its test points are constrained to. */
    #constraints = new Map();

    /** @type {{ attacker: object[], occluders: object[], target: object[] }|null} */
    #debugShapes;

    /** @type {LosResult|null} */
    #los = null;

    /**
     * @param {TokenDocument|Position} attackerDoc  The attacking token document or a position (AoE origin).
     * @param {TokenDocument} targetDoc             The target token document.
     * @param {Scene} scene                         The scene of both.
     * @param {object} [options]
     * @param {boolean} [options.debug=false]       Collect debug geometry and test every LOS point.
     */
    constructor(attackerDoc, targetDoc, scene, { debug = false } = {}) {
        const maxInset = scene.grid.size * 0.3;
        this.#attacker = attackerDoc;
        this.#target = targetDoc;
        this.#scene = scene;
        this.#debugShapes = debug ? { attacker: [], occluders: [], target: [] } : null;
        this.#settings = {
            creatureCover: getSetting("creatureCover"),
            filteredTargetPoints: getSetting("filteredTargetPoints") ?? "clear",
            ignoreFriendly: Boolean(getSetting("ignoreFriendly")),
            insetAttacker: Math.clamp(Number(getSetting("insetAttacker")) || 0, 1, maxInset),
            insetOccluder: Math.clamp(Number(getSetting("insetOccluder")) || 0, 0, maxInset),
            insetTarget: Math.clamp(Number(getSetting("insetTarget")) || 0, 1, maxInset),
            wallCover: ignoresWalls(attackerDoc?.actor) ? "threeQuarters" : "total",
            wallType: getSetting("wallCoverType")
        };
        this.#attackerVisionElevation = resolveVisionElevation(attackerDoc);
        this.#targetHeight = getCreatureHeight(targetDoc);
        this.#targetBottom = this.#targetHeight ? Number(targetDoc?.elevation ?? 0) : resolveVisionElevation(targetDoc);
    }

    /* -------------------------------------------- */

    /**
     * The Level of positions without one: the viewed Level of the active scene, else the scene's initial Level.
     * @type {Level|null}
     */
    get #level() {
        return ((this.#scene === canvas?.scene) ? canvas?.level : null) ?? this.#scene.initialLevel ?? null;
    }

    /**
     * The Level an attacker or target is on.
     * @param {TokenDocument|Position} doc
     * @returns {Level|null}
     */
    #levelOf(doc) {
        return this.#scene.levels.get(doc?.level?.id ?? doc?.level) ?? this.#level;
    }

    /** @type {{ threshold: number, total: number }} Cover Lines per attacker corner, and how many give ¾ cover. */
    get #lines() {
        const { grid } = this.#scene;
        if (grid.isHexagonal) return COVER.LINES.hexagonal;
        return (grid.isGridless && isEllipse(this.#target)) ? COVER.LINES.ellipse : COVER.LINES.square;
    }

    /** @type {LosResult|null} The LOS result of the last cover evaluation, if it was tested. */
    get los() {
        return this.#los;
    }

    /* -------------------------------------------- */

    /**
     * Evaluate the cover of the target against the attacker.
     * @returns {CoverResult}
     */
    evaluateCover() {
        const shapes = this.#debugShapes;
        const { cover, segs, los } = rateCover(this.#collectInput(), { keepProbes: Boolean(shapes) });
        this.#los = los;
        const bonus = COVER.BONUS[cover] ?? null;
        return shapes ? { bonus, cover, debugTokenShapes: shapes, debugSegments: segs } : { bonus, cover };
    }

    /**
     * Whether the attacker has line of sight to the target, considering walls only.
     * @returns {LosResult}
     */
    evaluateLOS() {
        if (!this.#attacker || !this.#target) return { hasLOS: true, targetLosPoints: [] };
        const input = { ...this.#collectWalls(this.#getArea()), los: this.#getSightLines() };
        return testLineOfSight(input, { all: Boolean(this.#debugShapes) });
    }

    /* -------------------------------------------- */
    /*  Collecting                                  */
    /* -------------------------------------------- */

    /**
     * Everything the rating needs, as plain data.
     * @returns {CoverInput}
     */
    #collectInput() {
        const { creatureCover, filteredTargetPoints, insetAttacker, insetTarget, wallCover } = this.#settings;
        const area = this.#getArea();
        const cornersOf = (doc, elevation, inset) => this.#prepareSamples(doc, elevation)
            .map(center => this.#buildCorners(center, doc, inset))
            .filter(corners => corners.length);
        const attackerCorners = cornersOf(this.#attacker, this.#attackerVisionElevation, insetAttacker);
        const targetCorners = cornersOf(this.#target, this.#targetBottom + (this.#targetHeight / 2), insetTarget);
        this.#debugShapes?.attacker.push(...attackerCorners);
        this.#debugShapes?.target.push(...targetCorners);
        const getSightLines = () => this.#getSightLines();
        let sightLines = null;
        return {
            lines: this.#lines,
            creatureCover, filteredTargetPoints, wallCover,
            attacker: { elevation: this.#attackerVisionElevation, corners: attackerCorners },
            target: { bottom: this.#targetBottom, height: this.#targetHeight, corners: targetCorners },
            ...this.#collectWalls(area),
            prisms: this.#collectCreaturePrisms(area),
            obstacles: this.#collectObstacles(area),
            // Only read when the lines give Total Cover
            get los() {
                return sightLines ??= getSightLines();
            }
        };
    }

    /**
     * The attacker's vision origin and the target's visibility test points.
     * @returns {{ origin: object, points: object[] }}
     */
    #getSightLines() {
        const { x, y } = this.#attacker.getVisionOrigin?.() ?? this.#attacker.getCenterPoint?.() ?? this.#attacker;
        const target = this.#target;
        return {
            origin: { x, y, elevation: this.#attackerVisionElevation },
            points: target.getVisibilityTestPoints?.() ?? [{ x: target.x, y: target.y, elevation: target.elevation ?? 0 }]
        };
    }

    /**
     * The box every Cover Line lies in: the union of the attacker's and the target's space.
     * @returns {PIXI.Rectangle}
     */
    #getArea() {
        const rect = (doc) => {
            const size = doc?.getSize?.();
            if (size) return new PIXI.Rectangle(doc.x, doc.y, size.width, size.height);
            const p = doc?.getCenterPoint?.() ?? doc;
            return new PIXI.Rectangle(p.x, p.y, 0, 0);
        };
        const a = rect(this.#attacker);
        const b = rect(this.#target);
        const x = Math.min(a.x, b.x) - 1;
        const y = Math.min(a.y, b.y) - 1;
        return new PIXI.Rectangle(x, y, Math.max(a.right, b.right) + 1 - x, Math.max(a.bottom, b.bottom) + 1 - y);
    }

    /**
     * The walls that can lie on a line, and the blockers that have to be tested through Foundry.
     * @param {PIXI.Rectangle} area
     * @returns {{ walls: WallData[], levelSplit: object|null, blocks: Function|null }}
     */
    #collectWalls(area) {
        const scene = this.#scene;
        const { wallType: type } = this.#settings;
        const from = this.#levelOf(this.#attacker);
        const to = this.#levelOf(this.#target);
        const levels = (from === to) ? [from] : [from, to];
        const rangeOf = level => [level.elevation.bottom, level.elevation.top];
        const levelSplit = (levels.length > 1) ? { from: rangeOf(from), to: rangeOf(to) } : null;

        const { rect, sceneRect } = scene.dimensions;
        const bounds = (type === "sight") ? sceneRect : rect;
        const insideBounds = (area.left >= bounds.left) && (area.right <= bounds.right)
            && (area.top >= bounds.top) && (area.bottom <= bounds.bottom);
        if (!insideBounds || changesWallCollision(type)) {
            return { walls: [], levelSplit: null, blocks: this.#createCoreTest(from, to, levelSplit) };
        }

        const walls = [];
        for (const level of levels) {
            const end = levelSplit ? ((level === from) ? "attacker" : "target") : undefined;
            for (const edge of level.edges.getEdges(area, { includeOuterBounds: false })) {
                const wall = (edge.type === "wall") ? readEdge(edge, type) : null;
                if (wall) walls.push({ ...wall, end });
            }
        }
        const hasSurfaces = levels.some(level => scene.getSurfaces({ type, level }).length);
        const blocks = hasSurfaces ? (a, b) => {
            const split = levelSplit ? levelSplitAt(a.elevation, b.elevation, levelSplit) : 1;
            return this.#crossesSurface(a, b, from, to, split) ? "total" : "none";
        } : null;
        return { walls, levelSplit, blocks };
    }

    /**
     * Whether a line crosses a surface: of the attacker's Level up to `split`, of the target's Level from there on.
     * @returns {boolean}
     */
    #crossesSurface(a, b, from, to, split) {
        const options = { type: this.#settings.wallType, mode: "any" };
        return this.#scene.testSurfaceCollision(a, b, { ...options, tMin: 0, tMax: split, level: from })
            || this.#scene.testSurfaceCollision(a, b, { ...options, tMin: split, tMax: 1, level: to });
    }

    /**
     * Core's collision test as a blocker: once per cover the scene's walls give, with a boundary shape whose
     * `_includeEdge(a, b)` picks the walls. It gets an edge's own endpoints, which identify the edge.
     * @param {Level} from
     * @param {Level} to
     * @param {object|null} levelSplit
     * @returns {(a: Position, b: Position) => CoverLevel}
     */
    #createCoreTest(from, to, levelSplit) {
        const scene = this.#scene;
        const { wallType: type } = this.#settings;
        scene.initializeEdges();
        const choices = new Map();
        for (const level of new Set([from, to])) {
            for (const edge of level.edges.values()) {
                const cover = (edge.type === "wall") ? getWallCover(edge.object) : null;
                if (cover) choices.set(edge.a, cover);
            }
        }
        const present = new Set(choices.values());
        const tests = COVER.KEYS.toReversed().filter(cover => (cover === "total") || ((cover !== "none") && present.has(cover)));
        const filters = new Map(tests.map(cover => {
            const shape = scene.dimensions.rect.clone();
            shape._includeEdge = a => (choices.get(a) ?? "total") === cover;
            return [cover, shape];
        }));
        const backend = CONFIG.Canvas.polygonBackends[type];
        return (a, b) => {
            const split = levelSplit ? levelSplitAt(a.elevation, b.elevation, levelSplit) : 1;
            if (this.#crossesSurface(a, b, from, to, split)) return "total";
            const origin = { x: a.x, y: a.y, elevation: a.elevation, ...getWallHeightBounds(a.elevation, b.elevation) };
            const collides = (cover, level, tMin, tMax) => (tMin < tMax) && backend.testCollision(origin, b, {
                type, mode: "any", level, tMin, tMax, edgeTypes: { source: false }, useThreshold: true,
                source: { level: from, object: { elevation: a.elevation }, origin },
                boundaryShapes: choices.size ? [filters.get(cover)] : []
            });
            return tests.find(cover => collides(cover, from, 0, split) || collides(cover, to, split, 1)) ?? "none";
        };
    }

    /**
     * Prisms of the creatures that can block a Cover Line. Left out: attacker and target, allies (setting), creatures
     * outside the area, the attacker's or target's mount, and prisms that contain the attacker's vision origin.
     * @param {PIXI.Rectangle} area
     * @returns {PrismData[]}
     */
    #collectCreaturePrisms(area) {
        const { ignoreFriendly } = this.#settings;
        const attackerId = this.#attacker?.id;
        const targetId = this.#target?.id;
        const { x, y } = this.#attacker.getCenterPoint?.() ?? this.#attacker;
        const z = this.#attackerVisionElevation;
        const prisms = [];
        for (const td of this.#scene.tokens) {
            if ((td.id === attackerId) || (td.id === targetId)) continue;
            if (ignoreFriendly && (this.#attacker?.disposition !== undefined) && (this.#attacker.disposition === td.disposition)) continue;
            if (!isBlockingCreatureToken(td)) continue;
            const size = td.getSize();
            if (!area.intersects(new PIXI.Rectangle(td.x, td.y, size.width, size.height))) continue;
            const riders = getRiderIds(td);
            if (riders.length && (riders.includes(attackerId) || riders.includes(targetId))) continue;
            const prism = this.#buildCreaturePrism(td);
            if (prism.maxZ <= prism.minZ) continue;
            if ((z >= prism.minZ) && (z <= prism.maxZ) && polygonContains(prism.points, x, y)) continue;
            prisms.push(prism);
            this.#debugShapes?.occluders.push(polygonToPoints(prism));
        }
        return prisms;
    }

    /**
     * The enabled Cover Obstacle behaviors whose region can lie on a line: inside the area, and on the Level of the
     * attacker, of the target, or one between them.
     * @param {PIXI.Rectangle} area
     * @returns {ObstacleData[]}
     */
    #collectObstacles(area) {
        const obstacles = [];
        const levels = [...spannedLevels(this.#levelOf(this.#attacker), this.#levelOf(this.#target), this.#scene.levels)];
        for (const region of this.#scene.regions) {
            const behaviors = region.behaviors.filter(b => !b.disabled && (b.type === COVER_OBSTACLE_TYPE));
            if (!behaviors.length || !region.bounds.intersects(area)) continue;
            if (!levels.some(level => region.includedInLevel(level))) continue;
            const flat = !Number.isFinite(region.elevation.bottom) && !Number.isFinite(region.elevation.top);
            for (const { system } of behaviors) {
                const { result, attackerInside } = system.evaluateTokens(this.#attacker, this.#target);
                if (result) {
                    if (result.blocked) obstacles.push({ cover: result.cover });
                } else obstacles.push({ flat, test: (a, b) => system.blocksLine(a, b, { attackerInside }).cover });
            }
        }
        return obstacles;
    }

    /**
     * The space of a creature and its height range.
     * @param {TokenDocument} td
     * @returns {PrismData}
     */
    #buildCreaturePrism(td) {
        const { insetOccluder } = this.#settings;
        const minZ = Number(td.elevation ?? 0);
        const maxZ = minZ + getCreatureHeight(td);
        const { x, y } = td.getCenterPoint();
        let polygon;
        if (this.#scene.grid.isGridless) {
            if (isEllipse(td)) {
                const radius = Math.max((getTokenExternalRadius(td) ?? 0) - insetOccluder, 1);
                polygon = new PIXI.Circle(x, y, radius).toPolygon();
            } else {
                const { width, height } = td.getSize();
                const inset = insetOccluder / Math.SQRT2;
                const w = Math.max(width - (2 * inset), 1);
                const h = Math.max(height - (2 * inset), 1);
                polygon = new PIXI.Rectangle(x - (w / 2), y - (h / 2), w, h).toPolygon();
            }
        } else {
            const points = td.getGridSpacePolygon().map(p => ({ x: p.x + td.x, y: p.y + td.y }));
            const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
            const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
            polygon = new PIXI.Polygon(points.map(p => {
                const dx = p.x - cx;
                const dy = p.y - cy;
                const length = Math.hypot(dx, dy) || 1;
                return { x: p.x - ((dx / length) * insetOccluder), y: p.y - ((dy / length) * insetOccluder) };
            }));
        }
        const { left, right, top, bottom } = polygon.getBounds();
        return { points: polygon.points, bounds: { left, right, top, bottom }, minZ, maxZ };
    }

    /**
     * Sample centers of a token at an elevation. Even-sized square tokens leave out their center (a grid corner).
     * @param {TokenDocument|Position} doc
     * @param {number} elevation
     * @returns {Position[]}
     */
    #prepareSamples(doc, elevation) {
        const samples = doc?.getContainmentTestPoints?.() ?? [{ x: doc.x, y: doc.y }];
        const center = doc?.getCenterPoint?.() ?? null;
        const size = doc?.width;
        const removeCenter = center && (doc.width === doc.height) && Number.isInteger(size) && ((size % 2) === 0) && (size >= 2);
        const level = doc?.level ?? this.#level;
        const kept = removeCenter ? samples.filter(p => (p.x !== center.x) || (p.y !== center.y)) : samples;
        return (kept.length ? kept : samples).map(point => ({ ...point, elevation, level }));
    }

    /**
     * Corners of a token around one sample center, by grid type and token shape, constrained to its space.
     * @param {Position} center
     * @param {TokenDocument|Position} td
     * @param {number} inset
     * @returns {Position[]}
     */
    #buildCorners(center, td, inset) {
        const { grid } = this.#scene;
        const elevation = center.elevation ?? 0;
        const level = center.level ?? null;
        const externalRadius = getTokenExternalRadius(td);
        if (externalRadius === null) return [{ elevation, level, x: center.x, y: center.y }];

        const radius = Math.min(externalRadius, grid.size / 2);
        let corners;
        if (grid.isHexagonal) {
            const scale = Math.min(1, (2 * radius) / grid.size);
            corners = grid.getShape().map(v => {
                const length = Math.hypot(v.x, v.y) || 1;
                return {
                    x: center.x + (v.x * scale) - ((v.x / length) * inset),
                    y: center.y + (v.y * scale) - ((v.y / length) * inset)
                };
            });
        } else if (grid.isGridless && isEllipse(td)) {
            const r = Math.max(radius - inset, 1);
            corners = polygonToPoints(new PIXI.Circle(center.x, center.y, r).toPolygon({ density: 8 }));
        } else {
            const d = inset / Math.SQRT2;
            const side = Math.max((radius * 2) - (2 * d), 1);
            corners = polygonToPoints(new PIXI.Rectangle(center.x - (side / 2), center.y - (side / 2), side, side).toPolygon());
        }
        for (const c of corners) {
            c.elevation = elevation;
            c.level = level;
        }
        return this.#constrain(td, corners);
    }

    /**
     * Drop the points a token can't reach from its movement origin (walls, surfaces), like core's
     * `TokenDocument#_constrainTestPoints`, but with one sweep polygon per token and evaluation.
     * @param {TokenDocument} td
     * @param {Position[]} points
     * @returns {Position[]}
     */
    #constrain(td, points) {
        let constraint = this.#constraints.get(td.id);
        if (constraint === undefined) {
            constraint = null;
            const scene = td.parent;
            const level = scene?.levels?.get(td.level);
            if (level) {
                const origin = td.getMovementOrigin();
                const outside = (origin.x < 0) || (origin.x > scene.dimensions.width)
                    || (origin.y < 0) || (origin.y > scene.dimensions.height);
                const { width, height } = td.getSize();
                const polygon = outside ? null : foundry.canvas.geometry.ClockwiseSweepPolygon.create(origin, {
                    type: "move", level, boundingBox: new PIXI.Rectangle(td.x, td.y, width, height)
                });
                constraint = { level, origin, outside, polygon };
            }
            this.#constraints.set(td.id, constraint);
        }
        if (!constraint) return points;
        const { level, origin, outside, polygon } = constraint;
        const originPoint = () => [{ ...origin, level: points[0]?.level ?? null }];
        if (outside) return originPoint();
        const options = { type: "move", mode: "any", level };
        const kept = points.filter(p => polygon.contains(p.x, p.y)
            && ((p.elevation === undefined) || !level.parent.testSurfaceCollision(origin, p, options)));
        return kept.length ? kept : originPoint();
    }
}

/* -------------------------------------------- */

/**
 * A wall edge as plain data, or null when it doesn't block the type.
 * @param {Edge} edge
 * @param {string} type  "move" or "sight".
 * @returns {WallData|null}
 */
function readEdge(edge, type) {
    const sense = edge[type];
    const { NONE, LIMITED, PROXIMITY } = CONST.EDGE_SENSE_TYPES;
    if (sense === NONE) return null;
    const distance = (sense >= PROXIMITY) ? edge.threshold?.[type] : 0;
    const range = getWallHeightRange(edge.object);
    return {
        ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y,
        cover: getWallCover(edge.object) ?? "total",
        direction: edge.direction ?? 0,
        limited: sense === LIMITED,
        threshold: distance ? { distance, proximity: sense === PROXIMITY } : null,
        minZ: range?.bottom, maxZ: range?.top
    };
}

/**
 * A token's vision elevation with prone mode applied to its height above the base elevation.
 * @param {TokenDocument|Position} doc
 * @returns {number}
 */
function resolveVisionElevation(doc) {
    const base = doc?.elevation ?? 0;
    const vision = doc?.getVisionOrigin?.()?.elevation ?? base;
    return base + applyProneMode(doc, vision - base);
}

/**
 * @param {{ points: number[] }} polygon
 * @returns {{ x: number, y: number }[]}
 */
function polygonToPoints(polygon) {
    const points = [];
    for (let i = 0; i < polygon.points.length; i += 2) points.push({ x: polygon.points[i], y: polygon.points[i + 1] });
    return points;
}
