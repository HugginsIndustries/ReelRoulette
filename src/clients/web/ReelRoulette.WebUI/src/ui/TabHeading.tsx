import { TextTabs, type TextTab } from "./TextTabs";

export interface TabHeadingProps<T extends string> {
  /** The heading's element id. */
  id: string;
  heading: string;
  sections: readonly TextTab<T>[];
  /** The section shown. */
  active: T;
  /** The strip of sections' name, such as "Filter sections". */
  sectionsLabel: string;
  onShow(section: T): void;
}

/**
 * A panel tab's heading, which names what the tab is on, such as its preset or its playlist, above its sections as text
 * tabs, as the Filter, Randomization, Settings, and Queue tabs have them.
 */
export function TabHeading<T extends string>({ id, heading, sections, active, sectionsLabel, onShow }: TabHeadingProps<T>) {
  return (
    <>
      <div class="tab-header">
        <h2 id={id}>{heading}</h2>
      </div>
      <TextTabs class="tab-sections" label={sectionsLabel} tabs={sections} active={active} onShow={onShow} />
    </>
  );
}
