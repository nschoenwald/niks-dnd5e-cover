/**
 * Feature: Cover Obstacle Sheet
 * Description: Config sheet of the Cover Obstacle behavior: "Infinite" sits next to the Interior Block Distance and
 *              locks it, and the distance shows the scene's units.
 *
 * @introduced v14.0.0 (from Simple Cover 5e 2.3.1's region-behavior-config)
 */
import CoverObstacleRegionBehaviorType from "../cover/obstacle.js";

export default class CoverObstacleRegionBehaviorConfig extends foundry.applications.sheets.RegionBehaviorConfig {

    /** @inheritDoc */
    async _onRender(context, options) {
        await super._onRender(context, options);
        const { fields } = CoverObstacleRegionBehaviorType.schema;
        const checkbox = this.element.querySelector(`[name="${fields.interiorNeverBlocks.fieldPath}"]`);
        const distanceInput = this.element.querySelector(`[name="${fields.interiorBlockDistance.fieldPath}"]`);
        if (!checkbox || !distanceInput) return;

        const distanceGroup = distanceInput.closest(".form-group");
        const checkboxGroup = checkbox.closest(".form-group");
        const checkboxLabel = document.createElement("label");
        checkboxLabel.className = "checkbox";
        checkboxLabel.append(checkbox, game.i18n.localize(fields.interiorNeverBlocks.label));
        checkboxGroup?.remove();
        distanceInput.before(checkboxLabel);

        let distance = distanceInput.value || "0";
        const updateLock = () => {
            if (checkbox.checked) distance = distanceInput.value || distance;
            distanceInput.value = checkbox.checked ? "" : distance;
            distanceInput.disabled = checkbox.checked;
            distanceInput.placeholder = checkbox.checked ? "∞" : "0";
        };
        updateLock();
        checkbox.addEventListener("change", updateLock);

        const units = this.document.parent?.parent?.grid?.units;
        if (units) {
            const span = document.createElement("span");
            span.className = "units";
            span.textContent = ` (${units})`;
            distanceGroup?.querySelector("label")?.append(span);
        }
    }
}
