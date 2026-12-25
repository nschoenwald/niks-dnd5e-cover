// Tests of the cover geometry, without Foundry: node --test tests/*.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { levelSplitAt, polygonContains, rateCover, resolveHeightCover, spannedLevels, testLineOfSight } from "../scripts/cover/geometry.js";

/** Corners of a 100px space, as the engine builds them for a square grid. */
const space = (x, y, inset = 2) => [
    { x: x + inset, y: y + inset }, { x: x + 100 - inset, y: y + inset },
    { x: x + 100 - inset, y: y + 100 - inset }, { x: x + inset, y: y + 100 - inset }
];
const wall = (ax, ay, bx, by, data = {}) => ({ ax, ay, bx, by, cover: "total", ...data });
const prism = (x, y, minZ = 0, maxZ = 5) => ({
    points: [x + 6, y + 6, x + 94, y + 6, x + 94, y + 94, x + 6, y + 94], minZ, maxZ,
    bounds: { left: x + 6, right: x + 94, top: y + 6, bottom: y + 94 }
});
/** Attacker at (0, 0), target at (400, 0), both 5 high. */
const scene = (data = {}) => ({
    lines: { threshold: 3, total: 4 }, filteredTargetPoints: "clear", creatureCover: "half", wallCover: "total",
    attacker: { elevation: 2.5, corners: [space(0, 0)] }, target: { bottom: 0, height: 5, corners: [space(400, 0)] },
    walls: [], prisms: [], obstacles: [],
    los: { origin: { x: 50, y: 50, elevation: 2.5 }, points: [{ x: 450, y: 50, elevation: 2.5 }] }, ...data
});
const cover = (data, options) => rateCover(scene(data), options).cover;
const full = [wall(300, -500, 300, 500)];

test("open ground gives no cover", () => assert.equal(cover(), "none"));

test("a solid wall gives total cover", () => assert.equal(cover({ walls: full }), "total"));

for (const filteredTargetPoints of ["clear", "dynamic", "blocked"]) {
    for (const count of [1, 2, 3, 4]) {
        test(`a solid wall gives total cover with ${count} reachable corners (${filteredTargetPoints})`, () => {
            const target = { bottom: 0, height: 5, corners: [space(400, 0).slice(0, count)] };
            assert.equal(cover({ walls: full, target, filteredTargetPoints }), "total");
        });
    }
}

test("corners the target can't reach count as clear, unless set to blocked", () => {
    const target = { bottom: 0, height: 5, corners: [space(400, 0).slice(0, 1)] };
    assert.equal(cover({ target }), "none");
    assert.equal(cover({ target, filteredTargetPoints: "blocked" }), "threeQuarters");
});

test("total cover drops to three-quarters when the target can be seen", () => {
    const los = { origin: { x: 50, y: 50, elevation: 2.5 }, points: [{ x: 200, y: 50, elevation: 2.5 }] };
    const result = rateCover(scene({ walls: full, los }));
    assert.equal(result.cover, "threeQuarters");
    assert.equal(result.los.hasLOS, true);
});

test("a wall gives the cover it is set to, and the stronger wall counts", () => {
    assert.equal(cover({ walls: [wall(300, -500, 300, 500, { cover: "half" })] }), "half");
    assert.equal(cover({ walls: [wall(300, -500, 300, 500, { cover: "none" })] }), "none");
    // Same endpoints, different choices
    assert.equal(cover({ walls: [wall(300, -500, 300, 500, { cover: "half" }), ...full] }), "total");
});

test("an attacker that ignores walls gives at most the capped cover", () => {
    assert.equal(cover({ walls: full, wallCover: "threeQuarters" }), "threeQuarters");
});

test("one-way walls only block from one side", () => {
    const covers = [1, 2].map(direction => cover({ walls: [wall(300, -500, 300, 500, { direction })] }));
    assert.deepEqual(covers.toSorted(), ["none", "total"]);
});

test("limited walls block in pairs", () => {
    const limited = x => wall(x, -500, x, 500, { limited: true });
    assert.equal(cover({ walls: [limited(300)] }), "none");
    assert.equal(cover({ walls: [limited(300), limited(320)] }), "total");
});

test("proximity walls let lines from close by through", () => {
    const threshold = { distance: 400, proximity: true };
    assert.equal(cover({ walls: [wall(300, -500, 300, 500, { threshold })] }), "none");
    assert.equal(cover({ walls: [wall(300, -500, 300, 500, { threshold: { ...threshold, distance: 100 } })] }), "total");
});

test("a wall blocks within its height range", () => {
    const low = maxZ => [wall(399, -500, 399, 500, { minZ: 0, maxZ })];
    assert.equal(cover({ walls: low(1) }), "none");
    assert.equal(cover({ walls: low(10) }), "total");
    assert.equal(cover({ walls: [wall(300, -500, 300, 500, { minZ: 20 })] }), "none");
});

test("walls of another level count on its part of the line", () => {
    const target = { bottom: 10, height: 5, corners: [space(400, 0)] };
    const levelSplit = { from: [0, 10], to: [10, 20] };
    const at = (x, end) => [wall(x, -500, x, 500, { end })];
    assert.equal(cover({ target, levelSplit, walls: at(150, "attacker") }), "total");
    assert.equal(cover({ target, levelSplit, walls: at(110, "target") }), "none");
});

test("level split: same rules as core", () => {
    const ranges = { from: [0, 10], to: [10, 20] };
    assert.equal(levelSplitAt(5, 15, ranges), 0.5);
    assert.equal(levelSplitAt(2, 8, ranges), 1);
    assert.equal(levelSplitAt(12, 18, ranges), 0);
});

test("creatures in between give their cover, not over their heads", () => {
    assert.equal(cover({ prisms: [prism(200, 0)] }), "half");
    // Lines along the edge of the space pass a single creature; a row of them blocks every line
    assert.equal(cover({ prisms: [prism(200, 0)], creatureCover: "threeQuarters" }), "half");
    const row = [{ ...prism(200, 0), points: [206, -94, 294, -94, 294, 194, 206, 194], bounds: { left: 206, right: 294, top: -94, bottom: 194 } }];
    assert.equal(cover({ prisms: row, creatureCover: "threeQuarters" }), "threeQuarters");
    assert.equal(cover({ prisms: [prism(200, 0, 20, 25)] }), "none");
    assert.equal(cover({ prisms: [prism(200, 300)] }), "none");
});

test("obstacles: fixed cover, cover per line, and flat ones are asked once per line", () => {
    assert.equal(cover({ obstacles: [{ cover: "threeQuarters" }] }), "threeQuarters");
    let calls = 0;
    const test = () => {
        calls += 1;
        return "half";
    };
    assert.equal(cover({ obstacles: [{ flat: true, test }] }), "half");
    assert.ok(calls <= 16, `${calls} calls`);
});

test("total cover from an obstacle stays, whatever can be seen", () => {
    const los = { origin: { x: 50, y: 50, elevation: 2.5 }, points: [{ x: 200, y: 50, elevation: 2.5 }] };
    assert.equal(cover({ obstacles: [{ cover: "total" }], los }), "total");
});

test("the clearest space of a large target counts", () => {
    const target = { bottom: 0, height: 10, corners: [space(400, 0), space(400, 100)] };
    assert.equal(cover({ target, walls: [wall(399, -100, 399, 99)] }), "none");
});

test("probes are only kept on request", () => {
    assert.equal(rateCover(scene({ walls: full })).segs[0].probes, null);
    assert.ok(rateCover(scene({ walls: full }), { keepProbes: true }).segs[0].probes.length);
});

test("line of sight lists every point on request", () => {
    const los = { origin: { x: 50, y: 50, elevation: 0 }, points: [{ x: 200, y: 50, elevation: 0 }, { x: 450, y: 50, elevation: 0 }] };
    const { hasLOS, targetLosPoints } = testLineOfSight(scene({ walls: full, los }), { all: true });
    assert.equal(hasLOS, true);
    assert.deepEqual(targetLosPoints.map(p => p.blocked), [false, true]);
});

test("height rules: half needs half of the height, three-quarters three quarters", () => {
    const blockedUpTo = share => resolveHeightCover(f => ((f <= share) ? "total" : "none"));
    assert.equal(blockedUpTo(0.4), "none");
    assert.equal(blockedUpTo(0.5), "half");
    assert.equal(blockedUpTo(0.8), "threeQuarters");
    assert.equal(blockedUpTo(1), "total");
});

test("spannedLevels: both ends and the Levels between them", () => {
    const [cellar, ground, first, roof] = [-10, 0, 10, 20].map(base => ({ elevation: { base } }));
    const all = [cellar, ground, first, roof];
    assert.deepEqual([...spannedLevels(ground, ground, all)], [ground]);
    assert.deepEqual(new Set(spannedLevels(roof, ground, all)), new Set([roof, ground, first]));
    assert.deepEqual(new Set(spannedLevels(cellar, ground, all)), new Set([cellar, ground]));
});

test("polygonContains", () => {
    assert.equal(polygonContains([0, 0, 10, 0, 10, 10, 0, 10], 5, 5), true);
    assert.equal(polygonContains([0, 0, 10, 0, 10, 10, 0, 10], 15, 5), false);
});
