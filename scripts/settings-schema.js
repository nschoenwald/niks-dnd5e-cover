/**
 * Dashboard schema of Nik's DnD5e Cover: tabs → sections → settings.
 *
 * Registered with the dashboard of Nik's Foundry Tweaks (`main.js`), on a tab of its own ("Cover"). `main.js`
 * registers the Foundry settings from this schema too: this schema is each setting's only definition.
 * Keys are the ones Simple Cover 5e used, so `migration.js` can copy them; only Library Mode became
 * `enableCoverAutomation` (inverted), and `clientEnableHover` is new.
 *
 * @introduced v14.0.0
 */

const POSITION_CHOICES = [
    { value: "above", label: "Above the token" },
    { value: "on", label: "Centered on the token" },
    { value: "below", label: "Below the token" }
];

const COVER_CHOICES = [
    { value: "half", label: "Half Cover" },
    { value: "threeQuarters", label: "Three-Quarters Cover" },
    { value: "total", label: "Total Cover" }
];

/**
 * @returns {object[]} The tabs of this module's dashboard schema.
 */
export function getSettingsSchema() {
    return [
        {
            id: "cover",
            order: 45,
            label: "Cover",
            icon: "fa-solid fa-shield-halved",
            description: "Automatic cover for attack rolls and Dexterity saving throws, the hover label, and the rules the cover engine follows.",
            sections: [
                {
                    id: "coverAutomation",
                    title: "Cover Automation",
                    icon: "fa-solid fa-wand-magic-sparkles",
                    settings: [
                        {
                            key: "enableCoverAutomation",
                            kind: "workflow",
                            introduced: "14.0.0",
                            docs: "cover-automation",
                            keywords: ["cover", "attack", "AC", "saving throw", "Dexterity", "half cover", "three-quarters", "total cover", "library mode"],
                            name: "Cover Automation",
                            hint: "Works out the cover of each target when you roll an attack or a Dexterity saving throw: the target's AC or the save bonus includes it, the roll dialog shows it, and the target gets the matching cover condition. Off is the former Library Mode: other modules can still ask for cover through the API. Steps aside on its own while midi-qol calculates cover.",
                            type: "Boolean",
                            default: true,
                            scope: "world"
                        },
                        {
                            key: "onlyInCombat",
                            introduced: "14.0.0",
                            name: "Only in Combat",
                            hint: "Works out cover only while a combat encounter is running.",
                            type: "Boolean",
                            default: false,
                            scope: "world",
                            parentKey: "enableCoverAutomation"
                        },
                        {
                            key: "coverHints",
                            introduced: "14.0.0",
                            name: "Cover Notes in Roll Dialogs",
                            hint: "Shows a note with each target's cover in the attack and saving throw dialogs, with a menu to change it for this roll.",
                            type: "Select",
                            default: "conditional",
                            choices: [
                                { value: "none", label: "Never" },
                                { value: "conditional", label: "Only when there is cover" },
                                { value: "always", label: "Always" }
                            ],
                            scope: "world",
                            parentKey: "enableCoverAutomation"
                        },
                        {
                            key: "coverHintsGmMessage",
                            introduced: "14.0.0",
                            name: "Cover Change Indicators",
                            hint: "Marks attack targets and saving throw totals in the chat with a warning icon when the cover was changed in the roll dialog. Only the GM sees it.",
                            type: "Boolean",
                            default: true,
                            scope: "world",
                            parentKey: "enableCoverAutomation"
                        },
                        {
                            key: "ignoreAOECover",
                            introduced: "14.0.0",
                            name: "No Cover from Areas of Effect",
                            hint: "Saving throws against areas of effect ignore cover. Ranged areas covers areas that aren't cast on yourself or by touch (Fireball, not Burning Hands).",
                            type: "Select",
                            default: "none",
                            choices: [
                                { value: "none", label: "Off: areas use cover" },
                                { value: "range", label: "Ranged areas" },
                                { value: "all", label: "All areas" }
                            ],
                            scope: "world",
                            parentKey: "enableCoverAutomation"
                        },
                        {
                            key: "rmvCovCombat",
                            introduced: "14.0.0",
                            name: "Clear Cover on Turn Change",
                            hint: "Removes the cover conditions when the combat turn changes or the encounter ends.",
                            type: "Boolean",
                            default: true,
                            scope: "world",
                            parentKey: "enableCoverAutomation"
                        },
                        {
                            key: "rmvCovMovement",
                            introduced: "14.0.0",
                            name: "Clear Cover on Movement",
                            hint: "Removes the cover conditions when a token moves during combat.",
                            type: "Boolean",
                            default: false,
                            scope: "world",
                            parentKey: "enableCoverAutomation"
                        },
                        {
                            key: "coverRemovalScope",
                            introduced: "14.0.0",
                            name: "Whose Cover Is Cleared",
                            hint: "Which tokens lose their cover conditions when cover is cleared (turn change, movement, or the Remove Cover Effects button of the token controls).",
                            type: "Select",
                            default: "combatants",
                            choices: [
                                { value: "all", label: "All tokens on the scene" },
                                { value: "combatants", label: "Combatants only" },
                                { value: "players", label: "Player-owned tokens only" }
                            ],
                            scope: "world",
                            parentKey: "enableCoverAutomation"
                        }
                    ]
                },
                {
                    id: "coverRules",
                    title: "Cover Rules",
                    icon: "fa-solid fa-ruler-combined",
                    settings: [
                        {
                            key: "creatureCover",
                            kind: "rules",
                            introduced: "14.0.0",
                            docs: "cover-from-creatures",
                            keywords: ["creature", "token", "ally", "enemy", "half cover"],
                            name: "Cover from Creatures",
                            hint: "The cover a Cover Line gets when it passes through another creature. The rules give half cover; three-quarters was Simple Cover 5e's default.",
                            type: "Select",
                            default: "threeQuarters",
                            choices: COVER_CHOICES,
                            scope: "world"
                        },
                        {
                            key: "ignoreFriendly",
                            introduced: "14.0.0",
                            name: "Allies Don't Give Cover",
                            hint: "Creatures with the same disposition as the attacker don't block its Cover Lines.",
                            type: "Boolean",
                            default: false,
                            scope: "world",
                            parentKey: "creatureCover"
                        },
                        {
                            key: "proneCreatures",
                            introduced: "14.0.0",
                            name: "Height of Prone Creatures",
                            hint: "How tall a prone creature counts, as attacker, target or blocker.",
                            type: "Select",
                            default: "none",
                            choices: [
                                { value: "none", label: "Normal height" },
                                { value: "lowerSize", label: "One size smaller" },
                                { value: "half", label: "Half height" }
                            ],
                            scope: "world",
                            parentKey: "creatureCover"
                        },
                        {
                            key: "wallCoverType",
                            kind: "rules",
                            introduced: "14.0.0",
                            docs: "walls",
                            keywords: ["wall", "window", "door", "sight", "movement", "total cover"],
                            name: "Walls That Give Cover",
                            hint: "Which walls block Cover Lines: walls that block movement (a window gives cover, an invisible wall doesn't) or walls that block sight.",
                            type: "Select",
                            default: "move",
                            choices: [
                                { value: "move", label: "Walls that block movement" },
                                { value: "sight", label: "Walls that block sight" }
                            ],
                            scope: "world"
                        },
                        {
                            key: "filteredTargetPoints",
                            kind: "rules",
                            introduced: "14.0.0",
                            docs: "cover-engine",
                            keywords: ["corner", "wall", "clipping", "sample", "inset", "engine"],
                            name: "Corners Behind Walls",
                            hint: "When a wall cuts through the target's space, some of its corners can't be reached. Dynamic counts only the reachable corners, Blocked counts the others as blocked lines, Clear ignores them.",
                            type: "Select",
                            default: "dynamic",
                            choices: [
                                { value: "dynamic", label: "Dynamic" },
                                { value: "blocked", label: "Blocked" },
                                { value: "clear", label: "Clear" }
                            ],
                            scope: "world"
                        },
                        {
                            key: "insetAttacker",
                            introduced: "14.0.0",
                            name: "Attacker Inset (px)",
                            hint: "Moves the attacker's corners toward its center, so lines don't graze walls at the corner (at most 30% of the grid size).",
                            type: "Number",
                            min: 1, step: 1,
                            default: 1,
                            scope: "world",
                            parentKey: "filteredTargetPoints"
                        },
                        {
                            key: "insetTarget",
                            introduced: "14.0.0",
                            name: "Target Inset (px)",
                            hint: "Moves the target's corners toward its center (at most 30% of the grid size).",
                            type: "Number",
                            min: 1, step: 1,
                            default: 3,
                            scope: "world",
                            parentKey: "filteredTargetPoints"
                        },
                        {
                            key: "insetOccluder",
                            introduced: "14.0.0",
                            name: "Blocking Creature Inset (px)",
                            hint: "Shrinks the space of creatures that block lines, so a line that only grazes a creature passes (at most 30% of the grid size).",
                            type: "Number",
                            min: 0, step: 1,
                            default: 6,
                            scope: "world",
                            parentKey: "filteredTargetPoints"
                        }
                    ]
                },
                {
                    id: "coverMeasurement",
                    title: "Gridless Scenes",
                    icon: "fa-solid fa-circle-nodes",
                    settings: [
                        {
                            key: "gridlessDistanceMode",
                            kind: "rules",
                            introduced: "14.0.0",
                            docs: "gridless-scenes",
                            keywords: ["gridless", "distance", "measure", "edge"],
                            name: "Gridless Distance",
                            hint: "How the hover label measures on gridless scenes: from token edge to token edge, or to the target's space.",
                            type: "Select",
                            default: "edgeToCenter",
                            choices: [
                                { value: "edgeToCenter", label: "To the target's space" },
                                { value: "edgeEdge", label: "Between token edges" }
                            ],
                            scope: "world"
                        },
                        {
                            key: "gridlessTokenShape",
                            kind: "workflow",
                            introduced: "14.0.0",
                            docs: "gridless-scenes",
                            keywords: ["gridless", "token shape", "ellipse", "circle", "rectangle"],
                            name: "Gridless Token Shape",
                            hint: "New tokens on gridless scenes get this shape, which the cover engine uses for their space. Choosing a shape offers to change existing tokens too.",
                            type: "Select",
                            default: "none",
                            choices: [
                                { value: "none", label: "No change" },
                                { value: "square", label: "Rectangle" },
                                { value: "circle", label: "Ellipse" }
                            ],
                            scope: "world"
                        }
                    ]
                },
                {
                    id: "coverHover",
                    title: "Hover Label",
                    icon: "fa-solid fa-ruler",
                    settings: [
                        {
                            key: "hover",
                            kind: "interface",
                            introduced: "14.0.0",
                            docs: "hover-label",
                            keywords: ["hover", "label", "distance", "cover icon", "ruler"],
                            name: "Hover Label",
                            hint: "With one of your tokens selected, hovering another token shows its cover against yours, and the distance between them, in a label like the ruler's. With Nik's DnD5e Tweaks' Armor Class on Hover, the cover icon shows next to the AC.",
                            type: "Select",
                            default: "coverAndDistance",
                            choices: [
                                { value: "off", label: "Off" },
                                { value: "coverOnly", label: "Cover icon only" },
                                { value: "coverAndDistance", label: "Cover icon and distance" }
                            ],
                            scope: "world"
                        },
                        {
                            key: "clientEnableHover",
                            introduced: "14.0.0",
                            pairedWith: "hover",
                            name: "Hover Label",
                            hint: "Shows the cover and distance label when you hover a token (if enabled by the GM).",
                            type: "Boolean",
                            default: true,
                            scope: "client"
                        },
                        {
                            key: "targetLabels",
                            introduced: "14.0.0",
                            name: "Keep Labels on Targets",
                            hint: "Your targeted tokens keep the label while they are targeted, not only while hovered.",
                            type: "Boolean",
                            default: false,
                            scope: "user",
                            parentKey: "clientEnableHover"
                        },
                        {
                            key: "hoverLabelPosition",
                            introduced: "14.0.0",
                            name: "Label Position",
                            hint: "Where the label appears. Pick the same side as Nik's DnD5e Tweaks' Armor Class Label Position to show both labels next to each other.",
                            type: "Select",
                            default: "above",
                            choices: POSITION_CHOICES,
                            scope: "user",
                            parentKey: "clientEnableHover"
                        },
                        {
                            key: "hoverLabelXOffset",
                            introduced: "14.0.0",
                            name: "Label X Offset (px)",
                            hint: "Moves the label to the right (negative: to the left).",
                            type: "Number",
                            step: 1,
                            default: 0,
                            scope: "user",
                            parentKey: "clientEnableHover"
                        },
                        {
                            key: "hoverLabelYOffset",
                            introduced: "14.0.0",
                            name: "Label Y Offset (px)",
                            hint: "Moves the label down (negative: up).",
                            type: "Number",
                            step: 1,
                            default: 0,
                            scope: "user",
                            parentKey: "clientEnableHover"
                        }
                    ]
                },
                {
                    id: "coverDiagnostics",
                    title: "Diagnostics",
                    icon: "fa-solid fa-bug",
                    settings: [
                        {
                            key: "debugCover",
                            introduced: "14.0.0",
                            docs: "debug-lines",
                            keywords: ["debug", "lines", "troubleshoot"],
                            name: "Cover Debug Lines",
                            hint: "Draws the Cover Lines, the token shapes and the blocking creatures on the canvas whenever cover is worked out. Only the GM sees them.",
                            type: "Boolean",
                            default: false,
                            scope: "world"
                        }
                    ]
                }
            ]
        }
    ];
}
