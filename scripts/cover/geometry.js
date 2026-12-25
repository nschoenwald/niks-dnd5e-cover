/**
 * Feature: Cover Geometry
 * Description: The cover engine's math, on plain data: Cover Lines between two sets of corners, tested against walls,
 *              creature prisms and obstacles at several heights of the target. No Foundry, PIXI or canvas access, so
 *              it runs in Node (`tests/geometry.test.mjs`). `evaluation.js` collects the data from a scene.
 *
 * @introduced v14.3.0 (split from evaluation.js)
 * @updated v14.4.0 (`spannedLevels`)
 *
 * Walls follow core's collision test (`ClockwiseSweepPolygon._testCollision`, mode "any"): line origin and end are
 * rounded, walls collinear with the origin or facing away are skipped, thresholds apply, and a limited wall blocks
 * only together with a second one. Each line is intersected with the walls once; a wall's height range is then
 * compared with the elevation at which each probe crosses it.
 *
 * All elevations are in scene distance units, x and y in canvas pixels.
 *
 * @typedef {"none"|"half"|"threeQuarters"|"total"} CoverLevel
 * @typedef {{ x: number, y: number, elevation?: number }} Point
 *
 * @typedef {object} WallData
 * @property {number} ax
 * @property {number} ay
 * @property {number} bx
 * @property {number} by
 * @property {CoverLevel} cover        The cover the wall gives.
 * @property {number} [direction=0]    Side it ignores lines from (CONST.EDGE_DIRECTIONS: 1 left, 2 right), 0 for none.
 * @property {boolean} [limited]       Blocks only together with a second limited wall.
 * @property {{ distance: number, proximity: boolean }|null} [threshold]  In pixels.
 * @property {number} [minZ]           Height range: blocks from minZ (included) to maxZ (excluded).
 * @property {number} [maxZ]
 * @property {"attacker"|"target"} [end]  With `levelSplit`: the end of the line whose Level the wall is in.
 *
 * @typedef {{ points: number[], minZ: number, maxZ: number, bounds: { left: number, right: number, top: number,
 *   bottom: number } }} PrismData       A creature: polygon as [x0, y0, x1, y1, …] and its height range.
 *
 * @typedef {object} ObstacleData
 * @property {CoverLevel} [cover]      Its cover on every line of the pair, or
 * @property {(a: Point, b: Point) => CoverLevel} [test]  its cover per line.
 * @property {boolean} [flat]          `test` doesn't depend on elevation: called once per line.
 *
 * @typedef {object} CoverInput
 * @property {{ threshold: number, total: number }} lines  Lines per attacker corner, and how many give ¾ cover.
 * @property {"clear"|"dynamic"|"blocked"} filteredTargetPoints
 * @property {CoverLevel} creatureCover
 * @property {CoverLevel} wallCover    The most cover walls can give this attacker.
 * @property {{ elevation: number, corners: Point[][] }} attacker  Corners per sampled space.
 * @property {{ bottom: number, height: number, corners: Point[][] }} target
 * @property {WallData[]} walls
 * @property {{ from: [number, number], to: [number, number] }|null} [levelSplit]  Elevation ranges of the Levels of
 *   attacker and target, when they differ.
 * @property {((a: Point, b: Point) => CoverLevel)|null} [blocks]  Further wall-like blockers, tested per probe:
 *   surfaces, or core's own collision test.
 * @property {PrismData[]} prisms
 * @property {ObstacleData[]} obstacles
 * @property {{ origin: Point, points: Point[] }} [los]  Line of sight: the vision origin and the target's test points.
 */

const ORDER = Object.freeze({ none: 0, half: 1, threeQuarters: 2, total: 3 });
const KEYS = Object.freeze(["none", "half", "threeQuarters", "total"]);
const EPSILON = 1e-8;

/**
 * Cover of the target: the attacker's corner with the clearest view counts.
 * @param {CoverInput} input
 * @param {object} [options]
 * @param {boolean} [options.keepProbes=false]  Keep the probes of every line, for the debug drawing.
 * @returns {{ cover: CoverLevel, segs: object[], los: object|null }}  `segs`: the lines of the corner that counts,
 *   `los`: the line of sight result, if it had to be tested.
 */
export function rateCover(input, { keepProbes = false } = {}) {
    const attackers = input.attacker.corners.flat().map(corner => {
        const point = { ...corner, elevation: input.attacker.elevation };
        return { point, walls: wallsFacing(input.walls, point) };
    });
    let best = null;
    for (const corners of input.target.corners) {
        if (!corners.length) continue;
        for (const attacker of attackers) {
            const rating = rateCorner(input, attacker, corners, best, keepProbes);
            if (!rating) continue;
            best = rating;
            if (best.clear && !keepProbes) return { cover: "none", segs: [], los: null };
        }
    }
    if (!best) return { cover: "none", segs: [], los: null };

    let cover = KEYS[best.level];
    let los = null;
    if ((cover === "total") && input.los && !best.segs.some(s => s.nonWallTotal)) {
        los = testLineOfSight(input, { all: keepProbes });
        if (los.hasLOS) {
            cover = "threeQuarters";
            for (const seg of best.segs) {
                seg.lineCover = "threeQuarters";
                seg.reach = true;
            }
        }
    }
    return { cover, segs: best.segs, los };
}

/**
 * Whether the vision origin sees any of the target's test points, considering walls only.
 * @param {CoverInput} input
 * @param {object} [options]
 * @param {boolean} [options.all=false]  Test every point, for the debug drawing.
 * @returns {{ hasLOS: boolean, targetLosPoints: { x: number, y: number, blocked: boolean }[] }}
 */
export function testLineOfSight(input, { all = false } = {}) {
    const { origin, points } = input.los;
    const walls = wallsFacing(input.walls, origin);
    const targetLosPoints = [];
    let hasLOS = false;
    for (const point of points) {
        const blocked = wallCoverAt(input, wallCrossings(walls, origin, point), origin, point) === ORDER.total;
        targetLosPoints.push({ blocked, x: point.x, y: point.y });
        if (blocked) continue;
        hasLOS = true;
        if (!all) break;
    }
    return { hasLOS, targetLosPoints };
}

/* -------------------------------------------- */
/*  Rating                                      */
/* -------------------------------------------- */

/**
 * Rate the lines from one attacker corner to the corners of one space of the target. Stops as soon as the corner
 * can't beat the best one.
 * @param {CoverInput} input
 * @param {{ point: Point, walls: WallData[] }} attacker
 * @param {Point[]} targetCorners
 * @param {object|null} best
 * @param {boolean} keepProbes
 * @returns {object|null}  The rating, or null when it doesn't beat `best`.
 */
function rateCorner(input, attacker, targetCorners, best, keepProbes) {
    const { threshold, total } = input.lines;
    const dynamic = input.filteredTargetPoints === "dynamic";
    const missing = (input.filteredTargetPoints === "blocked") ? Math.max(0, total - targetCorners.length) : 0;
    const active = dynamic ? targetCorners.length : total;
    const needed = dynamic ? Math.max(1, Math.floor(targetCorners.length * 0.75)) : threshold;

    let half = 0;
    let threeQuarters = missing;
    let totals = 0;
    const segs = [];
    const beatsBest = () => {
        const level = levelOf();
        const reachable = Math.max(0, active - half - threeQuarters);
        return !best || (level < best.level) || ((level === best.level) && (reachable > best.reachable));
    };
    // Total Cover: no line to a corner the target can reach gets through. Corners behind a wall don't turn it into
    // less, whatever they count as otherwise.
    const levelOf = () => {
        if (totals === targetCorners.length) return ORDER.total;
        if (threeQuarters >= needed) return ORDER.threeQuarters;
        return ((half + threeQuarters) >= 1) ? ORDER.half : ORDER.none;
    };

    for (const corner of targetCorners) {
        const { lineCover, probes, nonWallTotal } = rateLine(input, attacker, corner);
        if (lineCover === "half") half += 1;
        else if (lineCover !== "none") threeQuarters += 1;
        if (lineCover === "total") totals += 1;
        segs.push({
            lineCover, nonWallTotal, a: attacker.point, b: corner, blocked: lineCover !== "none",
            probes: keepProbes ? probes : null
        });
        // Further lines only raise the level and lower the reachable count
        if (!beatsBest()) return null;
    }
    const level = levelOf();
    return { level, reachable: Math.max(0, active - half - threeQuarters), segs, clear: (level === 0) && (active === total) };
}

/**
 * Cover of one Cover Line, probing the heights of the target.
 * @param {CoverInput} input
 * @param {{ point: Point, walls: WallData[] }} attacker
 * @param {Point} corner
 * @returns {{ lineCover: CoverLevel, probes: object[], nonWallTotal: boolean }}
 */
function rateLine(input, { point: a, walls }, corner) {
    const { bottom, height } = input.target;
    // What doesn't depend on the height: which walls the line crosses, which creatures can be on it
    const crossings = wallCrossings(walls, a, corner);
    const prisms = prismsNear(input.prisms, a, corner);
    const flat = new Map();
    const probes = [];
    const coverAt = fraction => {
        const b = { ...corner, elevation: bottom + (height * fraction) };
        const probe = { fraction, ...probeLine(input, a, b, crossings, prisms, flat) };
        probes.push(probe);
        return probe.cover;
    };
    const lineCover = height ? resolveHeightCover(coverAt) : coverAt(0.5);
    const nonWallTotal = (lineCover === "total") && probes.some(p => (p.cover === "total") && (p.blocker !== "wall"));
    return { lineCover, probes, nonWallTotal };
}

/**
 * Cover of a line that ends at one height of the target: the strongest blocker on it.
 * @returns {{ cover: CoverLevel, blocker: "creature"|"region"|"wall"|null }}
 */
function probeLine(input, a, b, crossings, prisms, flat) {
    let order = 0;
    let blocker = null;
    if (prisms.some(prism => crossesPrism(a, b, prism))) {
        order = ORDER[input.creatureCover];
        blocker = "creature";
    }
    for (const obstacle of input.obstacles) {
        if (order === ORDER.total) break;
        let cover = obstacle.cover ?? flat.get(obstacle);
        if (cover === undefined) {
            cover = obstacle.test(a, b);
            if (obstacle.flat) flat.set(obstacle, cover);
        }
        if (ORDER[cover] > order) {
            order = ORDER[cover];
            blocker = "region";
        }
    }
    const most = ORDER[input.wallCover];
    if (order < most) {
        const fromWalls = Math.min(wallCoverAt(input, crossings, a, b), most);
        if (fromWalls > order) {
            order = fromWalls;
            blocker = "wall";
        }
    }
    return { cover: KEYS[order], blocker };
}

/**
 * Cover of a line from the heights of the target at which it is blocked.
 * @param {(fraction: number) => CoverLevel} coverAt
 * @returns {CoverLevel}
 */
export function resolveHeightCover(coverAt) {
    let strongest = 0;
    const levelAt = fraction => {
        const level = ORDER[coverAt(fraction)];
        strongest = Math.max(strongest, level);
        return level;
    };
    const isBlocked = fraction => levelAt(fraction) > 0;
    const toCover = level => KEYS[Math.min(level, strongest)];

    if (!isBlocked(0.5)) return "none";
    const upper = isBlocked(0.75);
    const lower = isBlocked(0.25);
    if (!upper && !lower) return "none";
    if (!upper) return isBlocked(0) ? toCover(1) : "none";
    if (!lower) return isBlocked(1) ? toCover(1) : "none";

    const bottom = levelAt(0);
    const top = levelAt(1);
    if (bottom && top) return toCover((Math.min(bottom, top) === ORDER.total) ? 3 : 2);
    if (bottom || top || isBlocked(0.15) || isBlocked(0.85)) return toCover(2);
    return toCover(1);
}

/* -------------------------------------------- */
/*  Walls                                       */
/* -------------------------------------------- */

/**
 * Orientation of three points: 0 when they are collinear.
 * @returns {number}
 */
function orient(ax, ay, bx, by, cx, cy) {
    return ((ay - cy) * (bx - cx)) - ((ax - cx) * (by - cy));
}

/**
 * The walls that can block lines from a point.
 * @param {WallData[]} walls
 * @param {Point} origin
 * @returns {WallData[]}
 */
function wallsFacing(walls, origin) {
    const x = Math.round(origin.x);
    const y = Math.round(origin.y);
    return walls.filter(w => {
        if (w.cover === "none") return false;
        const side = orient(w.ax, w.ay, w.bx, w.by, x, y);
        if (!side) return false;
        if (w.direction && (w.direction === ((side < 0) ? 1 : 2))) return false;
        if (!w.threshold) return true;
        const { distance, proximity } = w.threshold;
        const d = distanceToSegment(x, y, w);
        return proximity ? (d >= distance) : (d <= distance);
    });
}

function distanceToSegment(x, y, { ax, ay, bx, by }) {
    const dx = bx - ax;
    const dy = by - ay;
    const u = Math.min(1, Math.max(0, (((x - ax) * dx) + ((y - ay) * dy)) / ((dx * dx) + (dy * dy))));
    return Math.hypot(ax + (u * dx) - x, ay + (u * dy) - y);
}

/**
 * Where a line crosses the walls, seen from above.
 * @param {WallData[]} walls  The walls facing `a`.
 * @param {Point} a
 * @param {Point} b
 * @returns {{ wall: WallData, t: number }[]}  `t`: the crossing's place on the line, from 0 (excluded) to 1.
 */
function wallCrossings(walls, a, b) {
    const x0 = Math.round(a.x);
    const y0 = Math.round(a.y);
    const dx = Math.round(b.x) - x0;
    const dy = Math.round(b.y) - y0;
    const crossings = [];
    if (!dx && !dy) return crossings;
    for (const wall of walls) {
        const ex = wall.bx - wall.ax;
        const ey = wall.by - wall.ay;
        const denominator = (ey * dx) - (ex * dy);
        if (!denominator) continue;
        const ox = x0 - wall.ax;
        const oy = y0 - wall.ay;
        const t = ((ex * oy) - (ey * ox)) / denominator;
        if ((t <= 0) || (t > 1 + EPSILON)) continue;
        const u = ((dx * oy) - (dy * ox)) / denominator;
        if ((u < -EPSILON) || (u > 1 + EPSILON)) continue;
        crossings.push({ wall, t: Math.min(t, 1) });
    }
    return crossings;
}

/**
 * The strongest cover the walls give a line between two elevations.
 * @returns {number}  Cover order.
 */
function wallCoverAt(input, crossings, a, b) {
    let order = 0;
    const rise = b.elevation - a.elevation;
    const split = input.levelSplit ? levelSplitAt(a.elevation, b.elevation, input.levelSplit) : null;
    let limited = null;
    for (const { wall, t } of crossings) {
        const level = ORDER[wall.cover];
        if (level <= order) continue;
        if ((split !== null) && ((wall.end === "target") ? (t <= split) : (t > split))) continue;
        const z = a.elevation + (rise * t);
        if ((z < (wall.minZ ?? -Infinity)) || (z >= (wall.maxZ ?? Infinity))) continue;
        if (wall.limited) {
            limited ??= new Set();
            const key = `${wall.end}|${level}`;
            if (!limited.has(key)) {
                limited.add(key);
                continue;
            }
        }
        order = level;
    }
    if (input.blocks && (order < ORDER.total)) order = Math.max(order, ORDER[input.blocks(a, b)]);
    return order;
}

/**
 * The Levels a line between two Levels can pass: both ends and every Level whose base lies between theirs.
 * @template {{ elevation: { base: number } }} L
 * @param {L} from
 * @param {L} to
 * @param {Iterable<L>} levels  All Levels of the scene.
 * @returns {Set<L>}
 */
export function spannedLevels(from, to, levels) {
    const spanned = new Set([from, to]);
    const low = Math.min(from.elevation.base, to.elevation.base);
    const high = Math.max(from.elevation.base, to.elevation.base);
    for (const level of levels) {
        if ((level.elevation.base > low) && (level.elevation.base < high)) spanned.add(level);
    }
    return spanned;
}

/**
 * Where on a line the target's Level takes over from the attacker's: walls of the attacker's Level count up to there,
 * walls of the target's Level from there on (core's `DetectionMode` does the same).
 * @param {number} z0
 * @param {number} z1
 * @param {{ from: [number, number], to: [number, number] }} ranges  Bottom and top of both Levels.
 * @returns {number}  From 0 to 1.
 */
export function levelSplitAt(z0, z1, { from, to }) {
    const interval = ([bottom, top]) => {
        const delta = z1 - z0;
        if (!delta) return [(bottom <= z0) ? -Infinity : Infinity, (top >= z0) ? Infinity : -Infinity];
        const t0 = (bottom - z0) / delta;
        const t1 = (top - z0) / delta;
        return (t0 > t1) ? [t1, t0] : [t0, t1];
    };
    const [from0, from1] = interval(from);
    const [to0, to1] = interval(to);
    if ((to0 > 1) || (to1 < 0)) return 1;
    if ((from0 > 1) || (from1 < 0)) return 0;
    if (Math.min(from1, 1) > Math.min(to1, 1)) return 1;
    if (Math.max(from0, 0) > Math.max(to0, 0)) return 0;
    return Math.max(Math.min(from1, 1), Math.max(to0, 0));
}

/* -------------------------------------------- */
/*  Creatures                                   */
/* -------------------------------------------- */

/**
 * The prisms whose bounds the box around a line touches.
 * @param {PrismData[]} prisms
 * @param {Point} a
 * @param {Point} b
 * @returns {PrismData[]}
 */
function prismsNear(prisms, a, b) {
    if (!prisms.length) return prisms;
    const left = Math.min(a.x, b.x);
    const right = Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const bottom = Math.max(a.y, b.y);
    return prisms.filter(({ bounds }) => (bounds.right >= left) && (bounds.left <= right)
        && (bounds.bottom >= top) && (bounds.top <= bottom));
}

/**
 * Whether a 3D line crosses a prism: clip it to the prism's height, then test the rest against the polygon.
 * @param {Point} p
 * @param {Point} q
 * @param {PrismData} prism
 * @returns {boolean}
 */
function crossesPrism(p, q, { points, minZ, maxZ }) {
    let ax = p.x;
    let ay = p.y;
    let bx = q.x;
    let by = q.y;
    const rise = q.elevation - p.elevation;
    if (rise) {
        const t1 = (minZ - p.elevation) / rise;
        const t2 = (maxZ - p.elevation) / rise;
        const low = Math.max(0, Math.min(t1, t2));
        const high = Math.min(1, Math.max(t1, t2));
        if (low > high) return false;
        ax = p.x + ((q.x - p.x) * low);
        ay = p.y + ((q.y - p.y) * low);
        bx = p.x + ((q.x - p.x) * high);
        by = p.y + ((q.y - p.y) * high);
    } else if ((p.elevation < minZ) || (p.elevation > maxZ)) return false;

    if (polygonContains(points, ax, ay) || polygonContains(points, bx, by)) return true;
    for (let i = 0; i < points.length; i += 2) {
        const j = (i + 2) % points.length;
        if (segmentsCross(ax, ay, bx, by, points[i], points[i + 1], points[j], points[j + 1])) return true;
    }
    return false;
}

/**
 * Whether a polygon contains a point (even-odd rule, as PIXI.Polygon#contains).
 * @param {number[]} points
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
export function polygonContains(points, x, y) {
    let inside = false;
    for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
        const xi = points[i];
        const yi = points[i + 1];
        const xj = points[j];
        const yj = points[j + 1];
        if (((yi > y) !== (yj > y)) && (x < (((xj - xi) * ((y - yi) / (yj - yi))) + xi))) inside = !inside;
    }
    return inside;
}

function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
    const denominator = ((dy - cy) * (bx - ax)) - ((dx - cx) * (by - ay));
    if (!denominator) return false;
    const t = (((dx - cx) * (ay - cy)) - ((dy - cy) * (ax - cx))) / denominator;
    if ((t < -EPSILON) || (t > 1 + EPSILON)) return false;
    const u = (((bx - ax) * (ay - cy)) - ((by - ay) * (ax - cx))) / denominator;
    return (u >= -EPSILON) && (u <= 1 + EPSILON);
}
