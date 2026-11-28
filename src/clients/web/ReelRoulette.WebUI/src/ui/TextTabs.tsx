import { SECTION_PROBLEM_TITLE, SectionProblemMark } from "./FieldValidation";

/** One text tab: what it shows, its label, and whether a field it holds is flagged, which its badge says. */
export interface TextTab<T extends string> {
  tab: T;
  label: string;
  problem: boolean;
}

export interface TextTabsProps<T extends string> {
  tabs: readonly TextTab<T>[];
  /** The tab shown, orange and underlined. */
  active: T;
  /** The strip's name, such as "Filter sections". */
  label: string;
  /** The strip's own class, which lays it out where it sits. */
  class: string;
  /** Each tab's class beside `tab text-tab`, where its place needs its own. */
  tabClass?: string;
  onShow(tab: T): void;
}

/**
 * A row of text tabs, the shared tab rule the Filter tab's sections and the profile dialog's pages follow: the tab shown
 * is orange and underlined, and one holding a flagged field shows the red badge, saying so as its tooltip.
 */
export function TextTabs<T extends string>({ tabs, active, label, class: className, tabClass, onShow }: TextTabsProps<T>) {
  return (
    <div class={className} role="tablist" aria-label={label}>
      {tabs.map(({ tab, label: tabLabel, problem }) => (
        <button
          key={tab}
          type="button"
          class={tabClass ? `tab text-tab ${tabClass}` : "tab text-tab"}
          role="tab"
          data-tab={tab}
          aria-selected={tab === active ? "true" : "false"}
          title={problem ? SECTION_PROBLEM_TITLE : undefined}
          onClick={() => onShow(tab)}
        >
          {tabLabel}
          <SectionProblemMark shown={problem} />
        </button>
      ))}
    </div>
  );
}
