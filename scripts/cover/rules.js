/**
 * Feature: Cover Rules
 * Description: Adjusts the cover of a roll by rules: the Active Effect changes "Increase Own Cover" (on the target)
 *              and "Reduce Target's Cover" (on the attacker), built-in rules for Sharpshooter, Spell Sniper, Wand of
 *              the War Mage and Sacred Flame, the deprecated actor flags, and the Ignores Cover item property.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's cover-rules)
 * @updated v14.1.2 (reports the feats, items and effects that changed the cover, for the roll dialog note)
 * @updated v14.3.0 (the Ignores Cover property no longer ignores Total Cover)
 *
 * Changes from Simple Cover 5e:
 * - Deprecated flags are read from this module's flag scope and from `flags.simplecover5e`, so actors keep them.
 * - An `upgradeCover` / `downgradeCover` flag given as an object without `steps` counts as one step (it was
 *   dropped: the object itself was read as the number of steps).
 * - The roll data of an activity is built once per roll, not once per target.
 */
import { COVER, LANG, LEGACY_ID, RULE_TYPES, SHIM_FLAGS } from "../constants.js";
import { MODULE_ID, log } from "../context.js";

const WAND_OF_THE_WAR_MAGE_IDENTIFIERS = new Set([
    "1-wand-of-the-war-mage", "wand-of-the-war-mage", "wand-of-the-war-mage-1", "wand-of-the-war-mage-2",
    "wand-of-the-war-mage-3"
]);

/**
 * An actor's item: by identifier, the English name only as a fallback.
 * @param {Actor} actor
 * @param {string} identifier
 * @param {RegExp} name
 * @returns {Item|null}
 */
function findItem(actor, identifier, name) {
    return actor?.items?.find(i => (i.identifier === identifier) || (!i.identifier && name.test(i.name ?? ""))) ?? null;
}

/**
 * Rules built into the module, shaped like Active Effect changes. `sourceOf` returns the item the rule comes from
 * (its name is shown in the roll dialog), or null where the rule doesn't apply.
 */
const BUILT_IN_RULES = [
    {
        type: "reduceTargetCover",
        value: 3,
        sourceOf: ({ actor }) => findItem(actor, "sharpshooter", /^sharpshooter$/i),
        conditions: [
            { k: `${MODULE_ID}.cover`, o: "in", v: ["half", "threeQuarters"] },
            { k: "roll.attack.type", v: "ranged" },
            { k: "roll.attack.classification", v: "weapon" }
        ]
    },
    {
        type: "reduceTargetCover",
        value: 3,
        sourceOf: ({ actor }) => findItem(actor, "spell-sniper", /^spell sniper$/i),
        conditions: [
            { k: `${MODULE_ID}.cover`, o: "in", v: ["half", "threeQuarters"] },
            { k: "roll.attack.classification", v: "spell" }
        ]
    },
    {
        type: "reduceTargetCover",
        value: 3,
        sourceOf: ({ actor }) => actor?.items?.find(i => {
            const isWand = WAND_OF_THE_WAR_MAGE_IDENTIFIERS.has(i.identifier) || /^wand of the war mage/i.test(i.name ?? "");
            return isWand && (i.system?.equipped === true) && (i.system?.attuned === true);
        }) ?? null,
        conditions: [
            { k: `${MODULE_ID}.cover`, v: "half" },
            { k: "roll.attack.classification", v: "spell" }
        ]
    },
    {
        type: "reduceTargetCover",
        value: 3,
        sourceOf: ({ item }) => (((item?.identifier === "sacred-flame") || (!item?.identifier && /^sacred flame$/i.test(item?.name ?? ""))) ? item : null),
        conditions: [
            { k: `${MODULE_ID}.cover`, o: "in", v: ["half", "threeQuarters"] },
            { k: "roll.type", v: "save" }
        ]
    }
];

/**
 * Parse a legacy flag value: booleans, numbers, objects, and object-like strings.
 * @param {*} value
 * @returns {*}
 */
function parseFlagValue(value) {
    if ((value == null) || (value === "")) return null;
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    const number = Number(trimmed);
    if (!Number.isNaN(number)) return number;
    try {
        return JSON.parse(trimmed.replace(/([{,]\s*)([A-Za-z_]\w*)(\s*:)/g, "$1\"$2\"$3"));
    } catch {
        return value;
    }
}

/**
 * Rules from the deprecated actor flags.
 * @param {Actor|null} actor
 * @param {string} type        Rule type.
 * @param {"d20"|"attack"|"save"} category
 * @returns {object[]}
 */
function shimFlags(actor, type, category) {
    const rules = [];
    if (!actor) return rules;
    for (const [name, shim] of Object.entries(SHIM_FLAGS)) {
        if (shim.type !== type) continue;
        for (const scope of [MODULE_ID, LEGACY_ID]) {
            const flag = actor.flags?.[scope]?.[name];
            if (flag == null) continue;
            const scopes = (flag === true) ? { attack: true } : flag;
            for (const key of ["all", category]) {
                const value = parseFlagValue(scopes?.[key]);
                if (!value) continue;
                foundry.utils.logCompatibilityWarning(
                    `The "${name}" flag is deprecated: use a "${MODULE_ID}.${type}" Active Effect change instead.`,
                    { since: "Nik's DnD5e Cover 14.0.0", until: "Nik's DnD5e Cover 15.0.0", once: true }
                );
                const isObject = (typeof value === "object");
                const { steps = shim.value ?? (isObject ? 1 : value), min, max = shim.max, condition } = isObject ? value : {};
                if ((typeof condition === "string") && condition.trim() && !actor.statuses?.has(condition)) continue;
                const count = Number(steps);
                if (!(count >= 1)) continue;
                const lower = COVER.ORDER[min] ?? COVER.ORDER.none;
                const upper = COVER.ORDER[max] ?? COVER.ORDER.total;
                rules.push({
                    type,
                    source: name,
                    value: Math.min(shim.value ?? 2, count),
                    conditions: [{
                        k: `${MODULE_ID}.cover`,
                        o: "in",
                        v: COVER.KEYS.slice(Math.min(lower, upper), Math.max(lower, upper) + 1)
                    }]
                });
            }
        }
    }
    return rules;
}

/* -------------------------------------------- */

/**
 * Register the rule change types and the Ignores Cover item property. Called in `init`.
 */
export function initCoverRules() {
    CONFIG.DND5E.itemProperties.ignoreCover = { label: `${LANG}.ItemProperties.IgnoreCover.Label` };
    for (const type of ["weapon", "spell", "feat"]) CONFIG.DND5E.validProperties[type]?.add("ignoreCover");

    const keyOptions = [
        { value: "d20", label: "DND5E.EFFECT.Change.Key.D20" },
        { value: "attack", label: "DND5E.EFFECT.Change.Key.Attack" },
        { value: "save", label: "DND5E.EFFECT.Change.Key.Save" }
    ];
    for (const type of RULE_TYPES) {
        CONFIG.ActiveEffect.changeTypes[`${MODULE_ID}.${type}`] = {
            label: `${LANG}.Rules.${type}.Label`,
            defaultPriority: 100,
            handler: dnd5e.documents.ActiveEffect5e._applyChangeRule,
            group: `${LANG}.Rules.Group`,
            keyOptions,
            skipConditions: true
        };
    }
}

/* -------------------------------------------- */

/**
 * The cover of a roll after the rules.
 * @param {Activity} activity
 * @param {string} [cover="none"]            Cover worked out by the engine (or chosen).
 * @param {Actor|null} [targetActor=null]
 * @param {string} [attackMode=""]           Attack mode of the roll (a thrown melee weapon is ranged).
 * @param {object} [rollData]                The activity's roll data for this attack mode, when already built.
 * @returns {{ cover: string, bonus: number|null, sources: string[] }}  `sources`: names of the feats, items and
 *   effects that changed the cover.
 */
export function ignoresCover(activity, cover = "none", targetActor = null, attackMode = "", rollData = null) {
    const { AppliedRules } = dnd5e.documents;
    const category = ["attack", "save"].includes(activity.type) ? activity.type : "d20";
    rollData ??= getActivityRollData(activity, attackMode);
    let effectiveCover = cover;
    const sources = [];

    const applyRules = (type, actor, item, direction) => {
        const data = {
            ...rollData,
            ...((actor && (actor !== activity.actor)) ? actor.getRollData() : null),
            [MODULE_ID]: { cover: effectiveCover },
            // Conditions written for Simple Cover 5e (taken over by the migration) use its key
            [LEGACY_ID]: { cover: effectiveCover }
        };
        const builtIn = BUILT_IN_RULES.filter(rule => rule.type === type)
            .map(rule => ({ ...rule, source: rule.sourceOf(activity)?.name }))
            .filter(rule => rule.source);
        const rules = [...shimFlags(actor, type, category), ...builtIn]
            .map(rule => ({ ...rule, type: `${MODULE_ID}.${type}`, conditions: new dnd5e.Filter.Filter(rule.conditions) }));
        // The largest step count wins, as with dnd5e's `toLargest`; its rule names the source
        let best = null;
        try {
            const matched = AppliedRules
                .createIterator([...AppliedRules.collect(`${category}:${MODULE_ID}.${type}`, actor, item), ...rules])
                .filterWith(data);
            for (const rule of matched) {
                const steps = Math.trunc(Number(rule.value) || 0);
                if (steps > (best?.steps ?? 0)) best = { steps, source: rule.source ?? rule.effect?.name };
            }
        } catch (err) {
            log("Cover rules failed", err);
        }
        if (!best) return;
        const before = effectiveCover;
        effectiveCover = COVER.KEYS[Math.clamp(COVER.ORDER[effectiveCover] + (direction * best.steps), 0, 3)];
        if ((effectiveCover !== before) && best.source) sources.push(best.source);
    };

    applyRules("increaseOwnCover", targetActor, null, 1);
    if ((category !== "d20") && (effectiveCover !== "none")) applyRules("reduceTargetCover", activity.actor, activity.item, -1);

    // Ignores Cover item property (deprecated by dnd5e-style rules, still honored)
    // Total Cover stays: there is nothing to aim at
    if (["half", "threeQuarters"].includes(effectiveCover) && activity.item?.system?.properties?.has?.("ignoreCover")) {
        effectiveCover = "none";
        sources.push(activity.item.name);
    }

    return { bonus: COVER.BONUS[effectiveCover], cover: effectiveCover, sources };
}

/**
 * Roll data of an activity for an attack mode.
 * @param {Activity} activity
 * @param {string} [attackMode=""]
 * @returns {object}
 */
export function getActivityRollData(activity, attackMode = "") {
    return activity.getRollData({ roll: { attackMode } });
}
