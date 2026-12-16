/**
 * Feature: Cover Engine
 * Description: DMG-style cover and line of sight of a target against an attacker on one scene. Cover Lines run from
 *              each attacker corner to the target's corners and are tested against walls, creature prisms and Cover
 *              Obstacle regions at several heights of the target. The best (least blocked) corner wins.
 *
 * @introduced v14.0.0 (rewrite of Simple Cover 5e 2.3.1's CoverEvaluation)
 * @updated v14.1.0 (walls with a cover choice give that cover, see wall-cover.js)
 *
 * Changes from Simple Cover 5e:
 * - Only creatures and regions inside the box around attacker and target are tested, each line first against a
 *   bounding box. Simple Cover tested every token and region of the scene on every probe of every line.
 * - Each token's corners are constrained to its space with one sweep polygon per token and evaluation. Core's
 *   `_constrainTestPoints` built a new sweep for every sample of a token (16 for a Gargantuan creature).
 * - Total cover from walls drops to three-quarters when the attacker can see the target, unless one of the best
 *   corner's lines is totally blocked by a creature or region. Simple Cover skipped the drop when any probe of any
 *   line anywhere in the evaluation hit a creature or region with total cover.
 * - Nothing to evaluate gives no cover instead of three-quarters.
 */
import { COVER, COVER_OBSTACLE_TYPE, coverKey } from "../constants.js";
import { getSetting } from "../context.js";
import { getRiderIds, getWallHeightBounds, ignoresWalls } from "../integrations/modules.js";
import { WALL_COVER_LEVELS, edgeCover, getWallOverrides } from "./wall-cover.js";
import {
    applyProneMode, getCreatureHeight, getTokenExternalRadius, isBlockingCreatureToken, isEllipse
} from "../utils/tokens.js";

/**
 * @typedef {import("../utils/tokens.js").Position} Position
 * @typedef {import("../constants.js").CoverLevel} CoverLevel
 * @typedef {{ polygon: PIXI.Polygon, bounds: PIXI.Rectangle, minZ: number, maxZ: number }} OccluderPrism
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

    /**
     * Walls with a cover choice: the choices by wall endpoints, the levels present, and the boundary shapes that filter
     * core's collision test (`default`: walls without a choice, `los`: walls that can give Total Cover, and one per
     * level: only the walls with that choice). Null when the scene has none.
     * @type {{ levels: string[], filters: Record<string, PIXI.Rectangle> }|null}
     */
    #wallOverrides;

    /** @type {number} Elevation of the attacker's vision origin (prone mode applied). */
    #attackerVisionElevation;

    /** @type {number} Height of the target in grid units (prone mode applied). */
    #targetHeight;

    /** @type {number} Elevation of the target's bottom, or of its vision origin without a height. */
    #targetBottom;

    /** @type {OccluderPrism[]} */
    #prisms = [];

    /** @type {{ obstacle: object, tokenResult: object|null, attackerInside: boolean }[]} */
    #regionObstacles = [];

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
        this.#wallOverrides = buildWallOverrideFilters(scene);
        this.#attackerVisionElevation = resolveVisionElevation(attackerDoc);
        this.#targetHeight = getCreatureHeight(targetDoc);
        this.#targetBottom = this.#targetHeight ? Number(targetDoc?.elevation ?? 0) : resolveVisionElevation(targetDoc);
    }

    /* -------------------------------------------- */

    /** @type {number} */
    get #distancePixels() {
        return this.#scene.dimensions?.distancePixels ?? 1;
    }

    /**
     * The Level of positions without one: the viewed Level of the active scene, else the scene's initial Level.
     * @type {Level|null}
     */
    get #level() {
        return ((this.#scene === canvas?.scene) ? canvas?.level : null) ?? this.#scene.initialLevel ?? null;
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
        this.#los = null;
        const area = this.#getArea();
        this.#prisms = this.#collectCreaturePrisms(area);
        this.#regionObstacles = this.#collectRegionObstacles(area);

        const attackerSamples = this.#prepareSamples(this.#attacker, this.#attackerVisionElevation);
        const targetSamples = this.#prepareSamples(this.#target, this.#targetBottom + (this.#targetHeight / 2));
        const attackerCornerSets = attackerSamples
            .map(center => this.#buildCorners(center, this.#attacker, this.#settings.insetAttacker))
            .filter(corners => corners.length);
        this.#debugShapes?.attacker.push(...attackerCornerSets);

        let best = null;
        for (const center of targetSamples) {
            const targetCorners = this.#buildCorners(center, this.#target, this.#settings.insetTarget);
            if (!targetCorners.length) continue;
            this.#debugShapes?.target.push(targetCorners);

            for (const attackerCorners of attackerCornerSets) {
                for (const aCorner of attackerCorners) {
                    const rating = this.#rateCorner(aCorner, targetCorners);
                    if (!best || (rating.coverLevel < best.coverLevel)
                        || ((rating.coverLevel === best.coverLevel) && (rating.reachable > best.reachable))) {
                        best = rating;
                        if (!this.#debugShapes && rating.clear) return this.#toResult("none", []);
                    }
                }
            }
        }
        if (!best) return this.#toResult("none", []);

        let cover = coverKey(best.coverLevel);
        if ((cover === "total") && !best.segs.some(seg => seg.nonWallTotal)) {
            this.#los = this.evaluateLOS();
            if (this.#los.hasLOS) {
                cover = "threeQuarters";
                for (const seg of best.segs) {
                    if (seg.lineCover !== "total") continue;
                    seg.lineCover = "threeQuarters";
                    seg.reach = true;
                }
            }
        }
        return this.#toResult(cover, best.segs);
    }

    /* -------------------------------------------- */

    /**
     * Whether the attacker has line of sight to the target, considering walls only.
     * @returns {LosResult}
     */
    evaluateLOS() {
        const attacker = this.#attacker;
        const target = this.#target;
        if (!attacker || !target) return { hasLOS: true, targetLosPoints: [] };

        const origin = { ...(attacker.getVisionOrigin?.() ?? attacker.getCenterPoint?.() ?? { x: attacker.x, y: attacker.y }) };
        origin.elevation = this.#attackerVisionElevation;
        origin.level = attacker.level ?? this.#level;

        const points = target.getVisibilityTestPoints?.() ?? [{ elevation: target.elevation ?? 0, x: target.x, y: target.y }];
        const targetLevel = target.level ?? this.#level;
        const targetRange = [this.#targetBottom, this.#targetBottom + this.#targetHeight];
        const targetLosPoints = [];
        let hasLOS = false;
        for (const p of points) {
            p.level = targetLevel;
            const blocked = this.#wallsBlock(origin, p, {
                elevations: targetRange, type: this.#settings.wallType, filter: this.#wallOverrides?.filters.los
            });
            targetLosPoints.push({ blocked, x: p.x, y: p.y });
            if (!blocked) {
                hasLOS = true;
                if (!this.#debugShapes) break;
            }
        }
        return { hasLOS, targetLosPoints };
    }

    /* -------------------------------------------- */
    /*  Setup                                       */
    /* -------------------------------------------- */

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
     * Prisms of the creatures that can block a Cover Line. Left out: attacker and target, allies (setting), creatures
     * outside the area, the attacker's or target's mount, and prisms that contain the attacker's vision origin.
     * @param {PIXI.Rectangle} area
     * @returns {OccluderPrism[]}
     */
    #collectCreaturePrisms(area) {
        const { ignoreFriendly } = this.#settings;
        const attackerId = this.#attacker?.id;
        const targetId = this.#target?.id;
        const { x, y } = this.#attacker.getCenterPoint?.() ?? this.#attacker;
        const z = this.#attackerVisionElevation * this.#distancePixels;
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
            if ((z >= prism.minZ) && (z <= prism.maxZ) && prism.polygon.contains(x, y)) continue;
            prisms.push(prism);
            this.#debugShapes?.occluders.push(polygonToPoints(prism.polygon));
        }
        return prisms;
    }

    /**
     * The enabled Cover Obstacle behaviors whose region can lie on a line, with their result for the pair.
     * @param {PIXI.Rectangle} area
     * @returns {{ obstacle: object, tokenResult: object|null, attackerInside: boolean }[]}
     */
    #collectRegionObstacles(area) {
        const result = [];
        for (const region of this.#scene.regions) {
            const behaviors = region.behaviors.filter(b => !b.disabled && (b.type === COVER_OBSTACLE_TYPE));
            if (!behaviors.length) continue;
            if (!region.bounds.intersects(area)) continue;
            for (const b of behaviors) {
                const { result: tokenResult, attackerInside } = b.system.evaluateTokens(this.#attacker, this.#target);
                if (tokenResult && !tokenResult.blocked) continue;
                result.push({ obstacle: b.system, tokenResult, attackerInside });
            }
        }
        return result;
    }

    /**
     * The 3D prism of a creature in canvas pixels.
     * @param {TokenDocument} td
     * @returns {OccluderPrism}
     */
    #buildCreaturePrism(td) {
        const { insetOccluder } = this.#settings;
        const elevation = Number(td.elevation ?? 0);
        const minZ = elevation * this.#distancePixels;
        const maxZ = (elevation + getCreatureHeight(td)) * this.#distancePixels;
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
        return { polygon, bounds: polygon.getBounds(), minZ, maxZ };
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

    /* -------------------------------------------- */
    /*  Rating                                      */
    /* -------------------------------------------- */

    /**
     * Rate the Cover Lines from one attacker corner to the corners of one target sample.
     * @param {Position} aCorner
     * @param {Position[]} targetCorners
     * @returns {{ coverLevel: number, reachable: number, segs: object[], clear: boolean }}
     */
    #rateCorner(aCorner, targetCorners) {
        const { filteredTargetPoints } = this.#settings;
        const { threshold, total } = this.#lines;
        let halfLines = 0;
        let threeQuartersLines = 0;
        let totalCoverLines = 0;
        const segs = [];

        for (const tCorner of targetCorners) {
            const { lineCover, probes, nonWallTotal } = this.#getTargetCover(aCorner, tCorner);
            if (lineCover === "half") halfLines += 1;
            else if (lineCover === "threeQuarters") threeQuartersLines += 1;
            else if (lineCover === "total") {
                threeQuartersLines += 1;
                totalCoverLines += 1;
            }
            segs.push({
                lineCover, nonWallTotal, a: aCorner, b: tCorner, blocked: lineCover !== "none",
                probes: this.#debugShapes ? probes : null
            });
        }

        const missingLines = Math.max(0, total - targetCorners.length);
        if (filteredTargetPoints === "blocked") {
            threeQuartersLines += missingLines;
            totalCoverLines += missingLines;
        }
        const dynamic = filteredTargetPoints === "dynamic";
        const activeLines = dynamic ? targetCorners.length : total;
        const threeQuartersThreshold = dynamic ? Math.max(1, Math.floor(targetCorners.length * 0.75)) : threshold;

        const reachable = Math.max(0, activeLines - halfLines - threeQuartersLines);
        let coverLevel = ((halfLines + threeQuartersLines) >= 1) ? 1 : 0;
        if (threeQuartersLines >= threeQuartersThreshold) coverLevel = 2;
        if (totalCoverLines >= activeLines) coverLevel = 3;
        return { coverLevel, reachable, segs, clear: (coverLevel === 0) && (activeLines === total) };
    }

    /**
     * Cover of one Cover Line, probing the heights of the target.
     * @param {Position} aCorner
     * @param {Position} tCorner
     * @returns {{ lineCover: CoverLevel, probes: object[], nonWallTotal: boolean }}
     */
    #getTargetCover(aCorner, tCorner) {
        const probes = [];
        const coverAt = fraction => {
            const tPoint = { ...tCorner, elevation: this.#targetBottom + (this.#targetHeight * fraction) };
            const { cover, blocker } = this.#getLineCover(aCorner, tPoint);
            probes.push({ fraction, cover, blocker });
            return cover;
        };
        const lineCover = this.#targetHeight ? resolveHeightCover(coverAt) : coverAt(0.5);
        const nonWallTotal = (lineCover === "total") && probes.some(p => (p.cover === "total") && (p.blocker !== "wall"));
        return { lineCover, probes, nonWallTotal };
    }

    /**
     * Cover the occluders give a line ending at one point of the target.
     * @param {Position} aCorner
     * @param {Position} tPoint
     * @returns {{ cover: CoverLevel, blocker: "creature"|"region"|"wall"|null }}
     */
    #getLineCover(aCorner, tPoint) {
        const { creatureCover, wallCover } = this.#settings;
        const from = { x: aCorner.x, y: aCorner.y, z: this.#attackerVisionElevation * this.#distancePixels };
        const to = { x: tPoint.x, y: tPoint.y, z: tPoint.elevation * this.#distancePixels };

        let cover = "none";
        let blocker = null;
        if (this.#prisms.length) {
            const minX = Math.min(from.x, to.x);
            const maxX = Math.max(from.x, to.x);
            const minY = Math.min(from.y, to.y);
            const maxY = Math.max(from.y, to.y);
            for (const prism of this.#prisms) {
                const b = prism.bounds;
                if ((b.right < minX) || (b.x > maxX) || (b.bottom < minY) || (b.y > maxY)) continue;
                if (segIntersectsPolygonPrism(from, to, prism)) {
                    cover = creatureCover;
                    blocker = "creature";
                    break;
                }
            }
        }

        for (const { obstacle, tokenResult, attackerInside } of this.#regionObstacles) {
            if (cover === "total") break;
            const result = tokenResult ?? obstacle.blocksLine(aCorner, tPoint, { attackerInside });
            if (result.blocked && (COVER.ORDER[result.cover] > COVER.ORDER[cover])) {
                cover = result.cover;
                blocker = "region";
            }
        }

        if (COVER.ORDER[cover] < COVER.ORDER[wallCover]) {
            const fromWalls = this.#getWallCover(aCorner, tPoint);
            if (COVER.ORDER[fromWalls] > COVER.ORDER[cover]) {
                cover = fromWalls;
                blocker = "wall";
            }
        }
        return { cover, blocker };
    }

    /**
     * Cover the walls give a line: walls without a choice give the default wall cover (Total, Three-Quarters for an
     * attacker that ignores walls), walls with a choice give their choice, capped by the default.
     * @param {Position} a
     * @param {Position} b
     * @returns {CoverLevel}
     */
    #getWallCover(a, b) {
        const { wallCover, wallType } = this.#settings;
        const overrides = this.#wallOverrides;
        if (this.#wallsBlock(a, b, { type: wallType, filter: overrides?.filters.default })) return wallCover;
        for (const level of overrides?.levels ?? []) {
            if (!this.#wallsBlock(a, b, { type: wallType, filter: overrides.filters[level] })) continue;
            return (COVER.ORDER[level] < COVER.ORDER[wallCover]) ? level : wallCover;
        }
        return "none";
    }

    /**
     * Whether walls or surfaces block the segment between two points.
     * @param {Position} a
     * @param {Position} b
     * @param {object} [options]
     * @param {string} [options.type="sight"]       Wall restriction type, "sight" or "move".
     * @param {number[]} [options.elevations]       Further elevations the line has to span (original Wall Height).
     * @param {PIXI.Rectangle} [options.filter]     Boundary shape whose `_includeEdge` picks the walls to test.
     * @returns {boolean}
     */
    #wallsBlock(a, b, { type = "sight", elevations = [], filter } = {}) {
        const { levels } = this.#scene;
        const source = {
            level: levels.get(a.level?.id ?? a.level),
            object: { elevation: a.elevation },
            origin: { x: a.x, y: a.y, elevation: a.elevation, ...getWallHeightBounds(a.elevation, b.elevation, ...elevations) }
        };
        const test = {
            level: levels.get(b.level?.id ?? b.level),
            point: { x: b.x, y: b.y, elevation: b.elevation }
        };
        const config = { type, edgeTypes: { source: false }, useThreshold: true };
        if (filter) config.boundaryShapes = [filter];
        return foundry.canvas.perception.DetectionMode._testCollision(source, test, config);
    }

    /**
     * @param {CoverLevel} cover
     * @param {object[]} segs
     * @returns {CoverResult}
     */
    #toResult(cover, segs) {
        const bonus = COVER.BONUS[cover] ?? null;
        return this.#debugShapes ? { bonus, cover, debugTokenShapes: this.#debugShapes, debugSegments: segs } : { bonus, cover };
    }
}

/* -------------------------------------------- */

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
 * Cover of a line from the heights of the target at which it is blocked.
 * @param {(fraction: number) => CoverLevel} coverAt
 * @returns {CoverLevel}
 */
function resolveHeightCover(coverAt) {
    let strongest = 0;
    const levelAt = fraction => {
        const level = COVER.ORDER[coverAt(fraction)];
        strongest = Math.max(strongest, level);
        return level;
    };
    const isBlocked = fraction => levelAt(fraction) > 0;
    const toCover = level => COVER.KEYS[Math.min(level, strongest)];

    if (!isBlocked(0.5)) return "none";
    const upper = isBlocked(0.75);
    const lower = isBlocked(0.25);
    if (!upper && !lower) return "none";
    if (!upper) return isBlocked(0) ? toCover(1) : "none";
    if (!lower) return isBlocked(1) ? toCover(1) : "none";

    const bottom = levelAt(0);
    const top = levelAt(1);
    if (bottom && top) return toCover((Math.min(bottom, top) === COVER.ORDER.total) ? 3 : 2);
    if (bottom || top || isBlocked(0.15) || isBlocked(0.85)) return toCover(2);
    return toCover(1);
}

/**
 * @param {PIXI.Polygon} polygon
 * @returns {{ x: number, y: number }[]}
 */
export function polygonToPoints(polygon) {
    const points = [];
    for (let i = 0; i < polygon.points.length; i += 2) points.push({ x: polygon.points[i], y: polygon.points[i + 1] });
    return points;
}

/**
 * Whether a 3D segment intersects a vertically extruded polygon: clip it to the prism's elevation band, then test
 * the remaining 2D segment against the polygon.
 * @param {{ x: number, y: number, z: number }} p
 * @param {{ x: number, y: number, z: number }} q
 * @param {OccluderPrism} prism
 * @returns {boolean}
 */
function segIntersectsPolygonPrism(p, q, { polygon, minZ, maxZ }) {
    let a = p;
    let b = q;
    if (p.z !== q.z) {
        const t1 = (minZ - p.z) / (q.z - p.z);
        const t2 = (maxZ - p.z) / (q.z - p.z);
        const tLo = Math.max(0, Math.min(t1, t2));
        const tHi = Math.min(1, Math.max(t1, t2));
        if (tLo > tHi) return false;
        a = { x: Math.mix(p.x, q.x, tLo), y: Math.mix(p.y, q.y, tLo) };
        b = { x: Math.mix(p.x, q.x, tHi), y: Math.mix(p.y, q.y, tHi) };
    } else if ((p.z < minZ) || (p.z > maxZ)) return false;

    if (polygon.contains(a.x, a.y) || polygon.contains(b.x, b.y)) return true;
    const pts = polygon.points;
    for (let i = 0; i < pts.length; i += 2) {
        const edgeA = { x: pts[i], y: pts[i + 1] };
        const edgeB = { x: pts[(i + 2) % pts.length], y: pts[(i + 3) % pts.length] };
        if (foundry.utils.lineSegmentIntersection(a, b, edgeA, edgeB)) return true;
    }
    return false;
}

/* -------------------------------------------- */

/**
 * Boundary shapes that let core's collision test see only some walls of a scene with wall cover choices. A shape
 * covers the whole scene (its bounds don't narrow the test) and filters edges by their endpoints.
 * @param {Scene} scene
 * @returns {{ levels: string[], filters: Record<string, PIXI.Rectangle> }|null}
 */
function buildWallOverrideFilters(scene) {
    const overrides = getWallOverrides(scene);
    if (!overrides) return null;
    const present = new Set(overrides.values());
    const filter = include => {
        const shape = scene.dimensions.rect.clone();
        shape._includeEdge = (a, b) => include(edgeCover(overrides, a, b));
        return shape;
    };
    const filters = {
        default: filter(cover => cover === undefined),
        los: filter(cover => (cover === undefined) || (cover === "total"))
    };
    const levels = WALL_COVER_LEVELS.filter(level => (level !== "none") && present.has(level));
    for (const level of levels) filters[level] = filter(cover => cover === level);
    return { levels, filters };
}
