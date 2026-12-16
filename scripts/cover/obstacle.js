/**
 * Feature: Cover Obstacle (Region Behavior)
 * Description: A Region Behavior that blocks Cover Lines through its region, like a creature does, up to the cover
 *              level it is set to. Target sizes and creature types can be exempt. When attacker and target are both
 *              inside, the interior rules decide (never, always, or beyond a distance).
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's CoverObstacleRegionBehaviorType)
 *
 * Change from Simple Cover 5e: a line that starts inside the region (the attacker stands in it) follows the
 * interior rules for the stretch to the region's edge. Simple Cover blocked every such line, even with "Infinite"
 * checked, so a creature standing in a hedge gave its targets cover from that hedge.
 */
import { LANG } from "../constants.js";
import { getTokenTokenDistance } from "../canvas/distance.js";

const { BooleanField, NumberField, SetField, StringField } = foundry.data.fields;

/** Sample point of `segmentizeMovementPath`: the line itself. */
const LINE_SAMPLE = [{ x: 0, y: 0 }];

export default class CoverObstacleRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {

    /** @override */
    static LOCALIZATION_PREFIXES = ["BEHAVIOR.TYPES.base", `${LANG}.RegionBehavior.CoverObstacle`];

    /** @override */
    static defineSchema() {
        const prefix = `${LANG}.RegionBehavior.CoverObstacle.FIELDS.cover.Options`;
        return {
            cover: new StringField({
                required: true,
                blank: false,
                initial: "threeQuarters",
                choices: {
                    half: `${prefix}.half`,
                    threeQuarters: `${prefix}.threeQuarters`,
                    total: `${prefix}.total`
                }
            }),
            sizes: new SetField(new StringField({ choices: () => CONFIG.DND5E.actorSizes })),
            types: new SetField(new StringField({ choices: () => CONFIG.DND5E.creatureTypes })),
            interiorNeverBlocks: new BooleanField(),
            interiorBlockDistance: new NumberField({ required: false, initial: 0, min: 0 })
        };
    }

    /* -------------------------------------------- */

    /**
     * Everything that doesn't depend on the line: the size and type filters, and whether the tokens are inside.
     * @param {TokenDocument|object} attacker   The attacker token document, or a position (AoE origin).
     * @param {TokenDocument} target
     * @returns {{ result: { blocked: boolean, cover: string }|null, attackerInside: boolean }}  `result` holds the
     *   result for every line of the pair, or null when `blocksLine` decides per line.
     */
    evaluateTokens(attacker, target) {
        const notBlocked = { blocked: false, cover: "none" };
        if (this.#isIgnoredToken(target)) return { result: notBlocked, attackerInside: false };
        const attackerInside = Boolean(attacker?.testInsideRegion?.(this.region)
            ?? this.region.testPoint({ x: attacker.x, y: attacker.y, elevation: attacker.elevation ?? 0 }));
        const targetInside = Boolean(target?.testInsideRegion?.(this.region));
        if (!attackerInside || !targetInside) return { result: null, attackerInside };

        let result;
        if (this.interiorNeverBlocks) result = notBlocked;
        else if (!this.interiorBlockDistance) result = { blocked: true, cover: this.cover };
        else {
            const blocked = getTokenTokenDistance(attacker, target) > this.interiorBlockDistance;
            result = blocked ? { blocked: true, cover: this.cover } : notBlocked;
        }
        return { result, attackerInside };
    }

    /* -------------------------------------------- */

    /**
     * Whether this obstacle blocks the Cover Line between two points, for a pair `evaluateTokens` left open.
     * @param {object} a  Attacker corner (x, y, elevation).
     * @param {object} b  Target point (x, y, elevation).
     * @param {object} [options]
     * @param {boolean} [options.attackerInside=false]  Whether the attacker stands inside the region.
     * @returns {{ blocked: boolean, cover: string }}
     */
    blocksLine(a, b, { attackerInside = false } = {}) {
        const notBlocked = { blocked: false, cover: "none" };
        const segments = this.region.segmentizeMovementPath([
            { x: a.x, y: a.y, elevation: a.elevation ?? 0 },
            { x: b.x, y: b.y, elevation: b.elevation ?? 0 }
        ], LINE_SAMPLE);
        if (!segments.length) return notBlocked;
        if (!attackerInside) return { blocked: true, cover: this.cover };

        // The line starts inside: the stretch up to the first exit follows the interior rules, re-entering blocks
        const { ENTER, EXIT, MOVE } = CONST.REGION_MOVEMENT_SEGMENTS;
        let exited = false;
        let inside = 0;
        for (const segment of segments) {
            if (segment.type === EXIT) exited = true;
            else if ((segment.type === ENTER) && exited) return { blocked: true, cover: this.cover };
            else if ((segment.type === MOVE) && !exited) {
                inside += Math.hypot(segment.to.x - segment.from.x, segment.to.y - segment.from.y);
            }
        }
        if (this.interiorNeverBlocks) return notBlocked;
        if (!this.interiorBlockDistance) return { blocked: true, cover: this.cover };
        const distancePixels = this.region.parent?.dimensions?.distancePixels ?? 1;
        return ((inside / distancePixels) > this.interiorBlockDistance) ? { blocked: true, cover: this.cover } : notBlocked;
    }

    /* -------------------------------------------- */

    /**
     * Whether the target is exempt through the size or creature type filter.
     * @param {TokenDocument} token
     * @returns {boolean}
     */
    #isIgnoredToken(token) {
        const actor = token?.actor;
        if (!actor) return false;
        if (this.sizes.size && this.sizes.has(actor.system?.traits?.size)) return true;
        return Boolean(this.types.size && this.types.has(actor.system?.details?.type?.value));
    }
}
