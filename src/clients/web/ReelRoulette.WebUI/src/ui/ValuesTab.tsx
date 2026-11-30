import type { ComponentChildren } from "preact";
import { UNLOADED_HEADING } from "../presets/presetHeading";
import type { ValuesSection, ValuesTab } from "../presets/valuesTab";
import { isFlagged } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { EditPresetDialog, heldAction, PresetsSection, PresetTab } from "./PresetTab";
import { ProfileContents } from "./ProfileContents";

export interface ValuesTabPanelProps {
  tab: ValuesTab;
  /** What the tab's element ids start with: its own `-tab`, its sections' `-body` and `-presets`, and its controls'. */
  prefix: string;
  /** What the tab's own section shows. */
  children: ComponentChildren;
}

/** The element of one of the tab's sections. */
function sectionElement(prefix: string, section: ValuesSection): HTMLElement | null {
  return document.getElementById(`${prefix}-${section === "values" ? "body" : "presets"}`);
}

/**
 * Shows the tab's own section, and the groups around the element with `id` in it, before it takes focus, with what the
 * next render gives them: an action held by it moves to it within the press, as the Filter tab's `showSection` says.
 */
export function revealInValues(prefix: string, id: string): void {
  sectionElement(prefix, "values")?.removeAttribute("hidden");
  sectionElement(prefix, "presets")?.setAttribute("hidden", "");
  for (let group = document.getElementById(id)?.closest("details"); group; group = group.parentElement?.closest("details")) {
    group.open = true;
  }
}

/**
 * The Settings or the Randomization tab: its own section, with the profile's values, and its Presets. Each section keeps
 * its place while the other shows. While the page doesn't hold the profile's values, its Presets says why they couldn't
 * be read, as its own section does, and nothing can be changed.
 */
export function ValuesTabPanel({ tab, prefix, children }: ValuesTabPanelProps) {
  const { store } = useApp();
  const view = store.profileReady.value ? tab.view.value : null;
  const section = tab.section.value;
  const flagged = !!view && Object.values(tab.fields.problems.value).some(isFlagged);
  const state = (action: "apply" | "addPreset" | "updatePreset") =>
    heldAction(view?.actions[action], (field) => tab.fields.heldReason(field, action === "apply" ? "to apply" : "first"));
  return (
    <>
      <PresetTab<ValuesSection>
        id={`${prefix}-tab`}
        prefix={prefix}
        heading={view?.heading ?? UNLOADED_HEADING}
        sections={[
          { tab: "values", label: tab.words.tab, problem: flagged },
          { tab: "presets", label: "Presets", problem: isFlagged(view?.newPresetNameProblem ?? null) }
        ]}
        active={section}
        sectionsLabel={`${tab.words.tab} sections`}
        onShow={(next) => tab.showSection(next)}
        unsaved={!!view?.unsaved}
        applying={tab.applying.value}
        apply={state("apply")}
        onDiscard={() => tab.discardChanges()}
        onApply={() => void tab.apply()}
      >
        <div id={`${prefix}-body`} class="settings-body themed-scrollbar" hidden={section !== "values"}>
          {children}
        </div>
        <div id={`${prefix}-presets`} class="preset-tab-body themed-scrollbar" hidden={section !== "presets"}>
          {section === "presets" ? <ProfileContents /> : null}
          {view ? (
            <PresetsSection
              id={`${prefix}-tab`}
              prefix={prefix}
              presets={view}
              holds={tab.words.current}
              applying={tab.applying.value}
              loadDisabled={view.loadDisabled}
              update={state("updatePreset")}
              add={state("addPreset")}
              nameProblem={view.newPresetNameProblem}
              nameFlagged={isFlagged(view.newPresetNameProblem)}
              actions={tab}
              menu={(id) => tab.presetGroups(id)}
            />
          ) : null}
        </div>
      </PresetTab>
      {view?.presetEdit ? <EditPresetDialog prefix={prefix} edit={view.presetEdit} view={view} actions={tab} /> : null}
    </>
  );
}
