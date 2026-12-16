import { useId, useRef, useState } from "preact/hooks";
import { SOURCE_OFF_REASON, SOURCES_PROBLEM, sourceLabel, type FilterSource } from "../filter/filterDialogModel";
import { NO_PLAYLISTS } from "../playlists/playlistWords";
import { HEX_COLOR_PROBLEM, randomProfileColor } from "../profiles/profileColors";
import { DEFAULT_PROFILE_SHOWS_ALL, profileNameProblem, type Profile } from "../profiles/profileModel";
import type { ProfileDialogTarget } from "../profiles/profiles";
import { categoryFold, type NewProfiles } from "../profiles/profileVisibility";
import type { ApiPreset } from "../state/appStore";
import { groupByCategory, type CatalogTagSnapshot, type CategoryGroup, type TagCatalogSnapshot } from "../tags/tagCatalog";
import { actionBlock, isFlagged, type FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { ColorPicker } from "./ColorPicker";
import { Dialog, SubmitField } from "./Dialog";
import { HeldButton, useFieldValidation, ValidatedField } from "./FieldValidation";
import { Icon } from "./Icon";
import { ProfileCircle } from "./ProfileCircle";
import { TextTabs } from "./TextTabs";

type ProfileTab = "general" | "sources" | "tags" | "presets" | "playlists";

/** The Presets page's groups, each shown only when it has any. */
const PRESET_GROUPS: readonly { kind: ApiPreset["kind"]; heading: string }[] = [
  { kind: "filter", heading: "Filter presets" },
  { kind: "settings", heading: "Settings presets" },
  { kind: "randomization", heading: "Randomization presets" }
];
type ProfileField = "name" | "color" | "sources";

/** The fields Save needs, in order: any problem in one disables it, since each is a field of the dialog Save is in. */
const FIELDS: readonly ProfileField[] = ["name", "color", "sources"];

/** Add Profile or Edit Profile, while one shows. */
export function ProfileDialogHost() {
  const { profiles } = useApp();
  const target = profiles.dialog.value;
  return target ? <ProfileDialog key={target.kind === "edit" ? target.id : "add"} target={target} /> : null;
}

/**
 * The source checks as they start: every listed source for Add Profile and a profile that follows all sources, so
 * choosing "Only these sources" starts from all of them, or the profile's chosen list, by id lower-cased.
 */
function startingChecks(own: Profile | null): ReadonlySet<string> | "all" {
  return !own || own.isDefault || own.followsAllSources ? "all" : new Set(own.sourceIds.map((id) => id.toLowerCase()));
}

/**
 * What the Tags, Presets, and Playlists tabs leave unchecked: tags, presets, and playlists by id, and categories by
 * `categoryFold`.
 */
interface Unchecked {
  tags: ReadonlySet<string>;
  categories: ReadonlySet<string>;
  presets: ReadonlySet<string>;
  playlists: ReadonlySet<string>;
}

/**
 * The Tags, Presets, and Playlists checks as they start: the profile's own lists for Edit Profile, and for Add Profile
 * what a profile added later would hide, so what Show in leaves out of profiles added later starts unchecked.
 */
function startingUnchecked(lists: NewProfiles | null): Unchecked {
  return {
    tags: new Set(lists?.hiddenTagIds ?? []),
    categories: new Set((lists?.hiddenCategoryIds ?? []).map(categoryFold)),
    presets: new Set(lists?.hiddenPresetIds ?? []),
    playlists: new Set(lists?.hiddenPlaylistIds ?? [])
  };
}

/** Every category the catalog has, Uncategorized included and last, each with its tags, as the Tags tab shows them. */
function tagCategories(catalog: TagCatalogSnapshot): CategoryGroup<CatalogTagSnapshot>[] {
  return groupByCategory(catalog.categories, catalog.tags, (tag) => tag, { withEmpty: true });
}

/**
 * Add Profile and Edit Profile: one in-app dialog whose General, Sources, Tags, Presets, and Playlists pages are text
 * tabs of the shared tab rule. General holds the name, under the field validation pattern, flagged when another profile
 * has it, and the color, from the color picker its color button opens, which starts Add Profile on a random color
 * clearly different from the other profiles'. Sources holds all of them, following newly added ones, or a chosen list,
 * of every source, those turned off on the server too. Tags checks every category and its tags, a category's tags
 * disabled while it is unchecked and keeping their checks, with Select all and Select none for the page and for each
 * category's tags, Presets each saved preset, and Playlists each playlist, saying so while the playlists haven't loaded;
 * what they leave unchecked the profile hides. A page holding a flagged field shows the tab's badge, and any problem
 * disables Save. Edit Profile has a red Delete that asks first. The default profile's has only the General fields, and
 * no Delete.
 */
function ProfileDialog({ target }: { target: ProfileDialogTarget }) {
  const { store, profiles, playlists } = useApp();
  const list = store.profiles.value ?? [];
  const own = target.kind === "edit" ? (list.find((profile) => profile.id === target.id) ?? null) : null;
  const tabs = !own?.isDefault;
  const id = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const colorButton = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState(own?.name ?? "");
  const [color, setColor] = useState(() => own?.color ?? randomProfileColor(list.map((profile) => profile.color)));
  const [colorOpen, setColorOpen] = useState(false);
  const [colorFlagged, setColorFlagged] = useState(false);
  const [followsAll, setFollowsAll] = useState(!own || own.isDefault || own.followsAllSources);
  const [checks, setChecks] = useState(() => startingChecks(own));
  const [unchecked, setUnchecked] = useState(() => startingUnchecked(own ?? store.newProfiles.peek()));
  const [tab, setTab] = useState<ProfileTab>("general");
  const sources = store.sources.value ?? [];
  const catalog = store.tagCatalog.value;
  const categories = catalog ? tagCategories(catalog) : [];
  const anyTag = categories.some(({ items }) => items.length > 0);
  const categoryKeys = categories.map(({ category }) => categoryFold(category.id));
  const tagKeys = categories.flatMap(({ items }) => items.map((tag) => tag.id));
  const presets = store.presets.value;
  const presetsListed = store.presetsListed.value;
  const playlistList = playlists.list.value;
  // What the Playlists page says in their place until they've loaded, or null once they have.
  const playlistMessage = playlists.listMessage.value;
  const playlistKeys = playlistMessage === null ? playlistList.map((playlist) => playlist.id) : [];
  const checked = (source: FilterSource) => checks === "all" || checks.has(source.id.toLowerCase());
  const chosen = sources.filter(checked);

  const problems: Record<ProfileField, FieldProblem | null> = {
    name: profileNameProblem(name, list, own?.id ?? null),
    color: colorFlagged ? { message: HEX_COLOR_PROBLEM } : null,
    sources: tabs && !followsAll && chosen.length === 0 ? { message: SOURCES_PROBLEM } : null
  };
  const saveDisabled = actionBlock(FIELDS, problems, FIELDS).disabled || profiles.saving.value;
  const others = list.filter((profile) => profile.id !== own?.id).map((profile) => profile.color);

  function showTab(next: ProfileTab): void {
    setColorOpen(false);
    setTab(next);
  }

  function toggleSource(source: FilterSource, on: boolean): void {
    const next = new Set(sources.filter(checked).map((each) => each.id.toLowerCase()));
    if (on) {
      next.add(source.id.toLowerCase());
    } else {
      next.delete(source.id.toLowerCase());
    }
    setChecks(next);
  }

  /** Checks the tag, category, or preset `key` of `kind` when `on`, or unchecks it. */
  function setShown(kind: keyof Unchecked, key: string, on: boolean): void {
    setUnchecked((current) => {
      const next = new Set(current[kind]);
      if (on) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return { ...current, [kind]: next };
    });
  }

  /** Checks every box of `kind` among `keys`, or unchecks them all. */
  function setAll(kind: keyof Unchecked, keys: readonly string[], on: boolean): void {
    setUnchecked((current) => {
      const next = new Set(current[kind]);
      keys.forEach((key) => (on ? next.delete(key) : next.add(key)));
      return { ...current, [kind]: next };
    });
  }

  function save(): void {
    if (saveDisabled) {
      return;
    }
    // A list that hasn't loaded is left out, keeping what the profile hides of that kind.
    void profiles.save(target, {
      name: name.trim(),
      color,
      followsAllSources: followsAll,
      sourceIds: chosen.map((source) => source.id),
      hidden: catalog
        ? {
            tagIds: tagKeys.filter((tagId) => unchecked.tags.has(tagId)),
            categoryIds: categories.filter(({ category }) => unchecked.categories.has(categoryFold(category.id))).map(({ category }) => category.id)
          }
        : null,
      hiddenPresetIds: presetsListed ? presets.filter((preset) => unchecked.presets.has(preset.id)).map((preset) => preset.id) : null,
      hiddenPlaylistIds: playlistMessage === null ? playlistKeys.filter((key) => unchecked.playlists.has(key)) : null
    });
  }

  return (
    <Dialog
      labelledBy={`${id}-title`}
      class={tabs ? "app-dialog profile-dialog has-tabs" : "app-dialog profile-dialog"}
      onCancel={() => profiles.closeDialog()}
      initialFocus={nameInput}
      selectInitial
    >
      <div class="dialog-body">
        <h3 id={`${id}-title`}>{own ? "Edit Profile" : "Add Profile"}</h3>
        {tabs ? (
          <TextTabs
            class="profile-tabstrip"
            label="Profile sections"
            tabs={[
              { tab: "general", label: "General", problem: isFlagged(problems.name) || colorFlagged },
              { tab: "sources", label: "Sources", problem: isFlagged(problems.sources) },
              { tab: "tags", label: "Tags", problem: false },
              { tab: "presets", label: "Presets", problem: false },
              { tab: "playlists", label: "Playlists", problem: false }
            ]}
            active={tab}
            onShow={showTab}
          />
        ) : null}
        <div class="profile-pages themed-scrollbar">
          <div class="profile-page" hidden={tab !== "general"}>
            <label class="profile-field-label" for={`${id}-name`}>
              Name
            </label>
            <SubmitField
              id={`${id}-name`}
              value={name}
              problem={problems.name}
              flagged={isFlagged(problems.name)}
              controlRef={nameInput}
              onInput={setName}
              onEnter={save}
            />
            <span class="profile-field-label">Color</span>
            <button
              type="button"
              ref={colorButton}
              class={colorOpen ? "profile-color-btn is-open" : "profile-color-btn"}
              title="Choose a color"
              onClick={() => setColorOpen((open) => !open)}
            >
              <ProfileCircle name={name} color={color} />
              <span class="profile-color-value">{color}</span>
            </button>
            <ColorPicker
              open={colorOpen}
              anchor={colorButton}
              color={color}
              onChange={setColor}
              onClose={() => setColorOpen(false)}
              pickRandom={(current) => randomProfileColor([...others, current])}
              onFlaggedChange={setColorFlagged}
            />
            {tabs ? null : <p class="filter-hint">{DEFAULT_PROFILE_SHOWS_ALL}</p>}
          </div>
          {tabs ? (
            <div class="profile-page" hidden={tab !== "sources"}>
              <div class="choice-stack">
                <label>
                  <input type="radio" name={`${id}-sources`} checked={followsAll} onChange={() => setFollowsAll(true)} />
                  <span>
                    All sources<small>Sources added later show too.</small>
                  </span>
                </label>
                <label>
                  <input type="radio" name={`${id}-sources`} checked={!followsAll} onChange={() => setFollowsAll(false)} />
                  <span>Only these sources</span>
                </label>
              </div>
              <fieldset class="profile-sources" disabled={followsAll}>
                <div class="setting-sub">
                  <SourceChecks sources={sources} checked={checked} problem={problems.sources} onToggle={toggleSource} />
                </div>
              </fieldset>
            </div>
          ) : null}
          {tabs ? (
            <div class="profile-page" hidden={tab !== "tags"}>
              {catalog && !anyTag ? (
                <span class="filter-hint">No tags yet.</span>
              ) : (
                <p class="filter-hint">A category's tags show only while the category does.</p>
              )}
              {anyTag ? (
                <CheckAll
                  allChecked={categoryKeys.every((key) => !unchecked.categories.has(key)) && tagKeys.every((key) => !unchecked.tags.has(key))}
                  noneChecked={categoryKeys.every((key) => unchecked.categories.has(key)) && tagKeys.every((key) => unchecked.tags.has(key))}
                  onSet={(on) => {
                    setAll("categories", categoryKeys, on);
                    setAll("tags", tagKeys, on);
                  }}
                />
              ) : null}
              {(anyTag ? categories : []).map(({ category, items: tags }) => {
                const shown = !unchecked.categories.has(categoryFold(category.id));
                const keys = tags.map((tag) => tag.id);
                return (
                  <div key={category.id} class="profile-tag-category">
                    <div class="profile-tag-head">
                      <label>
                        <input
                          type="checkbox"
                          checked={shown}
                          onChange={(event) => setShown("categories", categoryFold(category.id), event.currentTarget.checked)}
                        />{" "}
                        {category.name}
                      </label>
                      {keys.length > 0 ? (
                        <CategoryCheckAll
                          name={category.name}
                          off={!shown}
                          allChecked={keys.every((key) => !unchecked.tags.has(key))}
                          noneChecked={keys.every((key) => unchecked.tags.has(key))}
                          onSet={(on) => setAll("tags", keys, on)}
                        />
                      ) : null}
                    </div>
                    <fieldset class="profile-tag-grid" disabled={!shown}>
                      {tags.map((tag) => (
                        <label key={tag.id}>
                          <input
                            type="checkbox"
                            checked={!unchecked.tags.has(tag.id)}
                            onChange={(event) => setShown("tags", tag.id, event.currentTarget.checked)}
                          />{" "}
                          {tag.name}
                        </label>
                      ))}
                    </fieldset>
                  </div>
                );
              })}
            </div>
          ) : null}
          {tabs ? (
            <div class="profile-page" hidden={tab !== "presets"}>
              {presets.length > 0 ? (
                <CheckAll
                  allChecked={presets.every((preset) => !unchecked.presets.has(preset.id))}
                  noneChecked={presets.every((preset) => unchecked.presets.has(preset.id))}
                  onSet={(on) => setAll("presets", presets.map((preset) => preset.id), on)}
                />
              ) : null}
              {PRESET_GROUPS.map(({ kind, heading }) => {
                const group = presets.filter((preset) => preset.kind === kind);
                return group.length > 0 ? (
                  <div key={kind} class="profile-check-list">
                    <span class="profile-field-label">{heading}</span>
                    {group.map((preset) => (
                      <label key={preset.id}>
                        <input
                          type="checkbox"
                          checked={!unchecked.presets.has(preset.id)}
                          onChange={(event) => setShown("presets", preset.id, event.currentTarget.checked)}
                        />{" "}
                        {preset.name}
                      </label>
                    ))}
                  </div>
                ) : null;
              })}
              {presetsListed && presets.length === 0 ? <span class="filter-hint">No presets</span> : null}
            </div>
          ) : null}
          {tabs ? (
            <div class="profile-page" hidden={tab !== "playlists"}>
              {playlistKeys.length > 0 ? (
                <>
                  <CheckAll
                    allChecked={playlistKeys.every((key) => !unchecked.playlists.has(key))}
                    noneChecked={playlistKeys.every((key) => unchecked.playlists.has(key))}
                    onSet={(on) => setAll("playlists", playlistKeys, on)}
                  />
                  <div class="profile-check-list">
                    {playlistList.map((playlist) => (
                      <label key={playlist.id}>
                        <input
                          type="checkbox"
                          checked={!unchecked.playlists.has(playlist.id)}
                          onChange={(event) => setShown("playlists", playlist.id, event.currentTarget.checked)}
                        />{" "}
                        {playlist.name}
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <span class="filter-hint">{playlistMessage ?? NO_PLAYLISTS}</span>
              )}
            </div>
          ) : null}
        </div>
        <div class="dialog-actions">
          {own && !own.isDefault ? (
            <button type="button" class="btn btn-danger" onClick={() => void profiles.confirmDelete(own.id)}>
              Delete
            </button>
          ) : null}
          <span class="dialog-spacer" />
          <button type="button" class="btn" onClick={() => profiles.closeDialog()}>
            Cancel
          </button>
          <HeldButton id="profile-save" class="btn" disabled={saveDisabled} heldReason={null} onClick={save}>
            Save
          </HeldButton>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Every source, each a checkbox, checked together: with none checked the field is flagged, its icon just after the
 * first source's label. A source turned off on the server can be chosen, and says so as its tooltip.
 */
function SourceChecks({
  sources,
  checked,
  problem,
  onToggle
}: {
  sources: readonly FilterSource[];
  checked: (source: FilterSource) => boolean;
  problem: FieldProblem | null;
  onToggle: (source: FilterSource, on: boolean) => void;
}) {
  const pair = useFieldValidation<HTMLInputElement>({ problem, flagged: isFlagged(problem) });
  return (
    <>
      {sources.map((source, index) => {
        const row = (
          <label key={source.id} title={source.isEnabled ? undefined : SOURCE_OFF_REASON}>
            <input
              {...(index === 0 ? pair.control : pair.partner)}
              type="checkbox"
              checked={checked(source)}
              onChange={(event) => onToggle(source, event.currentTarget.checked)}
            />{" "}
            {sourceLabel(source)}
          </label>
        );
        return index === 0 ? (
          <span key={source.id} class="vfield vfield-after">
            {row}
            {pair.mark}
          </span>
        ) : (
          row
        );
      })}
    </>
  );
}

/**
 * Select all and Select none, above the Tags, Presets, or Playlists page's boxes, each disabled while it would change
 * nothing.
 */
function CheckAll({ allChecked, noneChecked, onSet }: { allChecked: boolean; noneChecked: boolean; onSet: (on: boolean) => void }) {
  return (
    <div class="profile-check-all">
      <button type="button" class="btn" disabled={allChecked} onClick={() => onSet(true)}>
        Select all
      </button>
      <button type="button" class="btn" disabled={noneChecked} onClick={() => onSet(false)}>
        Select none
      </button>
    </div>
  );
}

/**
 * A category's own Select all and Select none on the Tags page, a check and an X after its name. They set its tags only,
 * not its own box, each disabled while it would change nothing, and both with its tags while the category is off.
 */
function CategoryCheckAll({ name, off, allChecked, noneChecked, onSet }: { name: string; off: boolean; allChecked: boolean; noneChecked: boolean; onSet: (on: boolean) => void }) {
  return (
    <>
      <button type="button" class="icon-btn icon-btn-small" title="Select all" aria-label={`Select all in ${name}`} disabled={off || allChecked} onClick={() => onSet(true)}>
        <Icon name="check" />
      </button>
      <button type="button" class="icon-btn icon-btn-small" title="Select none" aria-label={`Select none in ${name}`} disabled={off || noneChecked} onClick={() => onSet(false)}>
        <Icon name="close" />
      </button>
    </>
  );
}
