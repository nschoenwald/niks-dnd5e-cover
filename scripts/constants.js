/**
 * Constants shared by the cover engine, the automation and the UI.
 *
 * @introduced v14.0.0
 */
import { MODULE_ID } from "./context.js";

/**
 * @typedef {"none"|"half"|"threeQuarters"|"total"} CoverLevel
 */

/** Id of the module this one replaces. Its settings, effects and regions are taken over once (migration.js). */
export const LEGACY_ID = "simplecover5e";

/** Root key of the language files, kept from Simple Cover 5e so the contributed translations still fit. */
export const LANG = "SIMPLE_COVER_5E";

/** Message data path of the per-target cover state used by the roll dialog and the GM chat indicator. */
export const COVER_TARGETS_PATH = `data.flags.${MODULE_ID}.targets`;

/** RegionBehavior type of the Cover Obstacle behavior. */
export const COVER_OBSTACLE_TYPE = `${MODULE_ID}.coverObstacle`;

/** RegionBehavior type Simple Cover 5e used. */
export const LEGACY_COVER_OBSTACLE_TYPE = `${LEGACY_ID}.coverObstacle`;

/** The two cover rule change types (`<module>.<type>`). */
export const RULE_TYPES = Object.freeze(["increaseOwnCover", "reduceTargetCover"]);

/**
 * Cover levels: keys in order, their numeric order, the dnd5e status effect ids, AC / DEX bonus (null: can't be
 * targeted), localization keys, and the number of Cover Lines per attacker corner by target shape with the count
 * that gives three-quarters cover.
 */
export const COVER = Object.freeze({
    KEYS: Object.freeze(["none", "half", "threeQuarters", "total"]),
    ORDER: Object.freeze({ none: 0, half: 1, threeQuarters: 2, total: 3 }),
    IDS: Object.freeze({ none: null, half: "coverHalf", threeQuarters: "coverThreeQuarters", total: "coverTotal" }),
    BONUS: Object.freeze({ none: 0, half: 2, threeQuarters: 5, total: null }),
    LABEL: Object.freeze({
        none: "DND5E.None",
        half: "EFFECT.DND5E.StatusHalfCover",
        threeQuarters: "EFFECT.DND5E.StatusThreeQuartersCover",
        total: "EFFECT.DND5E.StatusTotalCover"
    }),
    /** Short labels for the roll dialog's cover buttons. */
    SHORT_LABEL: Object.freeze({
        none: "DND5E.None",
        half: "DND5E.CoverHalf",
        threeQuarters: "DND5E.CoverThreeQuarters",
        total: "DND5E.CoverTotal"
    }),
    LABEL_PREFIX_KEY: "DND5E.Cover",
    HINT_KEYS: Object.freeze({
        attack: Object.freeze({
            none: `${LANG}.CoverHint.Attack.none`,
            half: `${LANG}.CoverHint.Attack.half`,
            threeQuarters: `${LANG}.CoverHint.Attack.threeQuarters`,
            total: `${LANG}.CoverHint.Attack.total`
        }),
        save: Object.freeze({
            none: `${LANG}.CoverHint.Save.none`,
            half: `${LANG}.CoverHint.Save.half`,
            threeQuarters: `${LANG}.CoverHint.Save.threeQuarters`,
            total: `${LANG}.CoverHint.Save.total`
        })
    }),
    LINES: Object.freeze({
        ellipse: Object.freeze({ threshold: 6, total: 8 }),
        hexagonal: Object.freeze({ threshold: 4, total: 6 }),
        square: Object.freeze({ threshold: 3, total: 4 })
    })
});

/** The dnd5e cover status ids, strongest first. */
export const COVER_STATUS_IDS = Object.freeze([COVER.IDS.total, COVER.IDS.threeQuarters, COVER.IDS.half]);

/**
 * Legacy actor flags (`flags.<module>.<name>.<all|attack|save>`) that are read as cover rules. `value` is the number
 * of cover steps and `max` the highest cover level the rule applies to.
 * @deprecated since Simple Cover 5e 2.3
 */
export const SHIM_FLAGS = Object.freeze({
    ignoreAllCover: { type: "reduceTargetCover", value: 3 },
    ignoreHalfCover: { type: "reduceTargetCover", value: 3, max: "half" },
    ignoreThreeQuartersCover: { type: "reduceTargetCover", value: 3, max: "threeQuarters" },
    upgradeCover: { type: "increaseOwnCover" },
    downgradeCover: { type: "reduceTargetCover" }
});

/** Clamp a cover order to a key. */
export function coverKey(order) {
    return COVER.KEYS[Math.clamp(order, 0, 3)];
}
