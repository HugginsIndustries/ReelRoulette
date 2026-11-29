// Shared by the mockup pages.
"use strict";

// The mockups carry only the icons they use, looked up by codepoint instead of by ligature, so markup can keep
// the WebUI's `<span class="material-symbol-icon">name</span>` form.
const ICON_CODEPOINTS = /*@ICON_CODEPOINTS@*/ {};

function setIcon(el, name) {
  el.dataset.icon = name;
  el.textContent = String.fromCodePoint(ICON_CODEPOINTS[name] || 0xe000);
  el.setAttribute("aria-hidden", "true");
}

function hydrateIcons(root) {
  (root || document).querySelectorAll(".material-symbol-icon:not([data-icon])").forEach((el) => {
    setIcon(el, el.textContent.trim());
  });
}

function iconSpan(name, extraClass) {
  const span = document.createElement("span");
  span.className = "material-symbol-icon" + (extraClass ? " " + extraClass : "");
  setIcon(span, name);
  return span;
}

/**
 * Shows or hides one of the field validation pattern's icons, its tooltip, or a setting's saved check, fading it in and
 * out over FADE_MS on its opacity. It stays rendered while it fades out, so an icon that takes room, such as the one
 * after a dropdown, keeps its place until it has faded, and a tooltip stays where it was. With reduced motion it shows
 * and hides at once.
 */
const FADE_MS = 250;
const fades = new WeakMap();
function fadeShown(el, shown) {
  if (!el || el.classList.contains("fade-shown") === shown) return;
  clearTimeout(fades.get(el));
  fades.delete(el);
  if (shown) {
    el.classList.add("fade-rendered");
    // Rendered transparent first, so the fade in runs.
    void el.offsetWidth;
    el.classList.add("fade-shown");
    return;
  }
  el.classList.remove("fade-shown");
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.classList.remove("fade-rendered");
    return;
  }
  fades.set(el, setTimeout(() => el.classList.remove("fade-rendered"), FADE_MS));
}

// The mockup's settings, kept per browser under one prefix, as the app keeps its device settings. The Mockup tab's own
// options start "mock." and the Developer section's settings "developer.", which a reset of the settings keeps.
const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem("rr-mockup." + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem("rr-mockup." + key, JSON.stringify(value));
    } catch {
      // Storage can be unavailable for file:// pages or private windows; the mockup still works without it.
    }
  },
  remove(key) {
    try {
      localStorage.removeItem("rr-mockup." + key);
    } catch {
      // As above.
    }
  },
  // Clears every setting except the Mockup tab's options, the Developer settings, and the bell's kept messages, which
  // aren't settings, as the app's reset clears every device setting except the Developer ones and the kept messages.
  clearSettings() {
    try {
      Object.keys(localStorage)
        .filter((key) => key.startsWith("rr-mockup.") && !/^rr-mockup\.(mock|developer)\./.test(key) && key !== "rr-mockup.notify.recent")
        .forEach((key) => localStorage.removeItem(key));
    } catch {
      // As above.
    }
  }
};

// Theme follows the system as the WebUI does, unless the mockup options override it.
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const pref = store.get("theme", "system");
  const dark = pref === "system" ? systemDark.matches : pref === "dark";
  document.documentElement.classList.toggle("theme-light", !dark);
  document.documentElement.classList.toggle("theme-dark", dark);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#1a1a1a" : "#eceff4");
}
systemDark.addEventListener("change", applyTheme);
applyTheme();

// The strict duration parser for the WebUI: whole MM:SS or HH:MM:SS with seconds and minutes under 60, or a
// plain number of seconds. Today's parser reads "1:7x" as 1:07 and "12abc" as 12 seconds; this one rejects both.
function parseDuration(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  let match = /^(\d+):(\d{1,2})$/.exec(raw);
  if (match) {
    const [m, s] = [Number(match[1]), Number(match[2])];
    return s < 60 ? m * 60 + s : "invalid";
  }
  match = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(raw);
  if (match) {
    const [h, m, s] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return m < 60 && s < 60 ? h * 3600 + m * 60 + s : "invalid";
  }
  return /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : "invalid";
}
// Times and dates as the app shows them: 24-hour times, and dates as YYYY-MM-DD, or MM-DD where the year isn't shown.
const two = (n) => String(n).padStart(2, "0");
// A local day as YYYY-MM-DD, as a date field holds it.
const dayText = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
// A time of day as HH:MM, or HH:MM:SS with `seconds`.
const clockText = (date, seconds = false) => `${two(date.getHours())}:${two(date.getMinutes())}` + (seconds ? `:${two(date.getSeconds())}` : "");
// A time as the bell's list and the admin view show it: its time of day for today, with MM-DD before it for another day.
function whenText(time, seconds = false) {
  const date = new Date(time);
  if (dayText(date) === dayText(new Date())) return clockText(date, seconds);
  return `${two(date.getMonth() + 1)}-${two(date.getDate())} ${clockText(date, seconds)}`;
}

// A duration as the WebUI's Filter tab shows it: MM:SS under an hour, HH:MM:SS from one hour up, each part two digits.
function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const [hours, minutes, secs] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  return hours >= 1 ? `${two(hours)}:${two(minutes)}:${two(secs)}` : `${two(minutes)}:${two(secs)}`;
}

const DURATION_PROBLEM = "Use MM:SS, HH:MM:SS, or seconds.";
function checkDuration(value) {
  return parseDuration(value) === "invalid" ? { message: DURATION_PROBLEM } : null;
}

/**
 * A field using the validation pattern. `check(value)` returns null when the value is valid, `{ empty: true }` while
 * a field that may sit empty, such as a name typed for an action, is empty, or `{ message }` for any other problem.
 * Such a field is never flagged while it is empty: the action that needs it is disabled instead. A field that must
 * always hold a value for the app to work, such as Advance after, returns `{ message }` when it is emptied, so it is
 * flagged and the user sees it. Any other problem is flagged as it is typed, and `holdAction` decides
 * whether it disables or holds the action.
 * `partners` are other controls checked with this one, such as the other dropdown of a pair, and focusing one shows the
 * tooltip too. The icon and tooltip stay with `input`.
 */
const allFields = new Set();

class ValidatedField {
  constructor(input, check, options) {
    const opts = options || {};
    this.input = input;
    this.check = check;
    this.pinned = !!opts.pinned;
    this.partners = opts.partners || [];
    this.hover = false;
    this.wrap = input.closest(".vfield");
    this.icon = this.wrap.querySelector(".vfield-icon");
    this.listeners = [];
    this.tip = document.createElement("div");
    this.tip.className = "vfield-tip";
    // Inside the field, so it shows in fullscreen and above a dialog; fixed, so scrolling bodies don't clip it.
    this.wrap.appendChild(this.tip);

    input.addEventListener("input", () => this.update());
    [input, ...this.partners].forEach((control) => {
      control.addEventListener("focus", () => this.place());
      control.addEventListener("blur", () => this.place());
    });
    this.icon.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") {
        this.hover = true;
        this.place();
      }
    });
    this.icon.addEventListener("pointerleave", () => {
      this.hover = false;
      this.place();
    });
    // A tap on the icon focuses the field, which shows the tooltip on touch screens.
    this.icon.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse") {
        event.preventDefault();
        input.focus();
      }
    });
    allFields.add(this);
    this.update();
  }

  get problem() {
    return this.input.disabled ? null : this.check(this.input.value);
  }

  /** A field that may sit empty is never flagged while it is empty. */
  get flagged() {
    const problem = this.problem;
    return !!problem && !problem.empty;
  }

  /** True while the action that uses this field can't proceed, for any problem. */
  get holds() {
    return !!this.problem;
  }

  /** True while a field that may sit empty is empty, which disables the action that needs it. */
  get disables() {
    return !!this.problem?.empty;
  }

  onChange(listener) {
    this.listeners.push(listener);
  }

  dispose() {
    allFields.delete(this);
  }

  reset(value) {
    if (value !== undefined) this.input.value = value;
    this.update();
  }

  update() {
    const problem = this.problem;
    const flagged = this.flagged;
    this.wrap.classList.toggle("is-invalid", flagged);
    fadeShown(this.icon, flagged);
    if (flagged) this.tip.textContent = problem.message;
    this.place();
    this.listeners.forEach((listener) => listener());
  }

  /**
   * Moves the user to the field and shows what it expects. It runs within the press that asked for it, after the
   * field's section shows, and focuses the field as a tap does, so the browser brings it into view, and above the
   * on-screen keyboard once that opens. Scrolling it first would leave its body scrolled as far as it goes without the
   * keyboard.
   */
  reveal() {
    this.input.focus();
    setTimeout(() => this.place(), 350);
  }

  place() {
    const shown =
      this.flagged &&
      (this.pinned || this.hover || [this.input, ...this.partners].includes(document.activeElement)) &&
      this.wrap.offsetParent !== null &&
      this.inScrollView();
    // Rendered before it is measured; hidden, it fades out where it was.
    fadeShown(this.tip, shown);
    if (!shown) return;
    const icon = this.icon.getBoundingClientRect();
    const tip = this.tip.getBoundingClientRect();
    const margin = 8;
    const above = icon.top - tip.height - 10 >= margin;
    const top = above ? icon.top - tip.height - 10 : icon.bottom + 10;
    let left = icon.right + 6 - tip.width;
    left = Math.max(margin, Math.min(left, window.innerWidth - tip.width - margin));
    this.tip.dataset.place = above ? "above" : "below";
    this.tip.style.top = `${Math.round(top)}px`;
    this.tip.style.left = `${Math.round(left)}px`;
    const arrowRight = left + tip.width - (icon.left + icon.width / 2) - 5;
    this.tip.style.setProperty("--arrow-right", `${Math.max(6, Math.round(arrowRight))}px`);
  }

  inScrollView() {
    const scroller = this.wrap.closest(".scroll-y");
    if (!scroller) return true;
    const view = scroller.getBoundingClientRect();
    const icon = this.icon.getBoundingClientRect();
    return icon.bottom > view.top && icon.top < view.bottom;
  }
}

/**
 * The Filter tab's Favorites and Blacklisted filters, checked as a pair: Favorites only with Blacklisted only matches
 * nothing, since no item is both. The icon sits after the Blacklisted dropdown, which a held action moves to. A
 * dropdown's change updates it; call `update()` after a checkbox changes and the dropdowns' disabled state follows.
 */
const FLAG_PAIR_PROBLEM = "Nothing is both a favorite and blacklisted. Use excluded for one of them.";
function flagPairField(favBox, favMode, blBox, blMode, options) {
  const check = () => (favBox.checked && favMode.value === "only" && blBox.checked && blMode.value === "only" ? { message: FLAG_PAIR_PROBLEM } : null);
  const field = new ValidatedField(blMode, check, { ...options, partners: [favMode] });
  [favMode, blMode].forEach((select) => select.addEventListener("change", () => field.update()));
  return field;
}

/**
 * The Filter tab's Only unrated and Min Rating, checked as a pair: Only unrated with a minimum rating matches nothing,
 * since a minimum leaves unrated files out. The icon sits after the Only unrated label, which a held action moves to.
 * `minimum()` gives the stars' value, 0 or null for none; the checkbox updates the field, and call `update()` after the
 * stars change.
 */
const RATING_PAIR_PROBLEM = "Nothing unrated has a minimum rating. Clear one of them.";
function ratingPairField(unratedBox, minimum, options) {
  const check = () => (unratedBox.checked && minimum() > 0 ? { message: RATING_PAIR_PROBLEM } : null);
  const field = new ValidatedField(unratedBox, check, options);
  unratedBox.addEventListener("change", () => field.update());
  return field;
}

/**
 * The Filter tab's Sources: with no source checked the filter matches nothing, so it is flagged. A source turned off on
 * the server can't be checked or unchecked and its files never match, so only the other sources count. The icon sits
 * after the first of them, which a held action moves to, and focusing any of them shows the tooltip. A checkbox's
 * change updates it; call `update()` after setting the checkboxes.
 */
const SOURCES_PROBLEM = "Check at least one source.";
function sourceChecksField(boxes, options) {
  const usable = boxes.filter((box) => !box.disabled);
  const check = () => (usable.some((box) => box.checked) ? null : { message: SOURCES_PROBLEM });
  const field = new ValidatedField(usable[0], check, { ...options, partners: usable.slice(1) });
  usable.forEach((box) => box.addEventListener("change", () => field.update()));
  return field;
}

/**
 * The Filter tab's Min and Max durations. Each is flagged as it is typed while it isn't a duration, and Max is flagged
 * too while both are durations and Max is below Min, which matches nothing; the same length in both is allowed. Typing
 * in Min checks Max again. Returns the two fields.
 */
const DURATION_ORDER_PROBLEM = "Use a maximum at or above the minimum.";
function durationRangeFields(minInput, maxInput, options) {
  const min = new ValidatedField(minInput, checkDuration, options);
  const max = new ValidatedField(maxInput, (value) => {
    const problem = checkDuration(value);
    if (problem) return problem;
    const [low, high] = [parseDuration(minInput.value), parseDuration(value)];
    return typeof low === "number" && typeof high === "number" && high < low ? { message: DURATION_ORDER_PROBLEM } : null;
  }, options);
  minInput.addEventListener("input", () => max.update());
  return { min, max };
}

/**
 * A custom range of the Filter tab's Date Filter: From and To, each the device's date picker, holding `YYYY-MM-DD`,
 * which compares as text in date order. A range needs both dates, so an emptied one is flagged, and so is a date
 * outside 1970 to 2099, which the server can't always resolve at the calendar's ends, and a To before its From is
 * flagged on To. Each icon sits after its field, as a dropdown's does, since a desktop browser draws its calendar
 * button at the field's right end. A picker may report a date only on `change`, and a change to From checks To again.
 * Returns the two fields.
 */
const DATE_START_PROBLEM = "Choose a start date.";
const DATE_END_PROBLEM = "Choose an end date.";
const DATE_ORDER_PROBLEM = "Choose an end date on or after the start date.";
const EARLIEST_DAY = "1970-01-01";
const LATEST_DAY = "2099-12-31";
const DATE_YEARS_PROBLEM = `Choose a date from ${EARLIEST_DAY.slice(0, 4)} to ${LATEST_DAY.slice(0, 4)}.`;
function dateRangeFields(fromInput, toInput, options) {
  // A browser keeps a date outside these and only marks it, so the check below flags it.
  [fromInput, toInput].forEach((input) => Object.assign(input, { min: EARLIEST_DAY, max: LATEST_DAY }));
  const outside = (value) => value < EARLIEST_DAY || value > LATEST_DAY;
  const from = new ValidatedField(fromInput, (value) => {
    if (!value) return { message: DATE_START_PROBLEM };
    return outside(value) ? { message: DATE_YEARS_PROBLEM } : null;
  }, options);
  const to = new ValidatedField(toInput, (value) => {
    if (!value) return { message: DATE_END_PROBLEM };
    if (outside(value)) return { message: DATE_YEARS_PROBLEM };
    return fromInput.value && value < fromInput.value ? { message: DATE_ORDER_PROBLEM } : null;
  }, options);
  fromInput.addEventListener("change", () => from.update());
  toInput.addEventListener("change", () => to.update());
  ["input", "change"].forEach((type) => fromInput.addEventListener(type, () => to.update()));
  return { from, to };
}

/**
 * A setting that applies without Save and must always hold a value, on a field using the validation pattern. A valid
 * value typed is saved only on Enter or when the field loses focus, so a value passed through on the way, such as the
 * "1" of "120", is never saved. While the field has focus, a value that is not valid stays flagged; once it loses focus,
 * or hides with its tab or the panel, it shows the value saved again, unflagged. A save that changes the value shows a
 * green check where the field's red icon sits for SETTING_SAVED_MS, then fades it out. Nothing shows when the value
 * stays as it was, or when a value that is not valid goes back to the one saved. A hidden field may get no blur, so
 * call `leaveSettingFields()` when the Settings tab hides or the panel closes.
 * `saved()` gives the value in use as the field shows it, and `save(text)` keeps a valid one. `show()` shows the value
 * saved again, as after a reset.
 */
const SETTING_SAVED_MS = 2000;
const settingFields = new Set();
function settingField(field, saved, save) {
  // Typed since the last save, or since the field showed the value saved.
  let edited = false;
  let savedTimer = null;
  const check = iconSpan("check_circle", "vfield-saved");
  field.wrap.append(check);
  const hideSaved = () => {
    clearTimeout(savedTimer);
    savedTimer = null;
    field.wrap.classList.remove("is-saved");
    fadeShown(check, false);
  };
  const showSaved = () => {
    hideSaved();
    field.wrap.classList.add("is-saved");
    fadeShown(check, true);
    savedTimer = setTimeout(hideSaved, SETTING_SAVED_MS);
  };
  const saveEdit = () => {
    if (!edited || field.holds) return;
    edited = false;
    const before = saved();
    save(field.input.value.trim());
    if (saved() !== before) showSaved();
  };
  const entry = {
    field,
    leave() {
      saveEdit();
      edited = false;
      field.reset(saved());
    },
    show() {
      edited = false;
      hideSaved();
      field.reset(saved());
    }
  };
  field.reset(saved());
  field.input.addEventListener("input", () => {
    edited = true;
    hideSaved();
  });
  field.input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") saveEdit();
  });
  field.input.addEventListener("blur", () => entry.leave());
  settingFields.add(entry);
  return entry;
}
function leaveSettingFields() {
  settingFields.forEach((entry) => entry.leave());
}

let placeQueued = false;
function placeAllTips() {
  if (placeQueued) return;
  placeQueued = true;
  requestAnimationFrame(() => {
    placeQueued = false;
    allFields.forEach((field) => field.place());
  });
}
window.addEventListener("scroll", placeAllTips, true);
window.addEventListener("resize", placeAllTips);

/**
 * Wires an action button to the fields it uses.
 * - A field that may sit empty disables the action while it is empty: it dims, and pressing it does nothing. So does
 *   any problem in a field `beside()` returns: a field that sits right next to the action, such as a new name beside
 *   its Add button, or a field of the dialog the action is in, since the dialog has the user's attention. The field's
 *   own icon and tooltip say why. A field in `beside()` is also one of `fields()`. So does `idle()` returning true,
 *   for an action with nothing to do, such as Apply with no changes. So does `unavailable()` returning a reason, for
 *   an action that can't be used now when no field says why, such as Add Preset with the default filter; the reason is
 *   its tooltip. Disabling wins over holding.
 * - While it isn't idle, `blocked()` returning a reason blocks it, for an action whose reason has to be seen on a phone
 *   or tablet, which shows no tooltip, such as Apply while presets would take each other's names: its label dims, a dot
 *   it has turns red, as a held one's does, the reason is its tooltip, and pressing it calls `onBlocked(reason)` in
 *   place of the action. Blocking wins over everything but `idle()`.
 * - Otherwise a flagged field elsewhere holds it: the button's label dims, its tooltip says why, and the red badge
 *   shows on its top-right corner, or a red dot for an icon button that has one in its place, such as Add Preset.
 *   Pressing it does nothing but take the user to the first field that holds it.
 * Call the returned `refresh()` when what `idle()`, `blocked()`, or `unavailable()` reads changes.
 */
function holdAction(button, fields, options) {
  const opts = options || {};
  const ownTitle = button.getAttribute("title");

  const unavailable = () => (opts.unavailable ? opts.unavailable() : null);
  const idle = () => !!(opts.idle && opts.idle());
  const blockedBy = () => (!idle() && opts.blocked ? opts.blocked() : null);

  function disabled() {
    if (idle()) return true;
    if (blockedBy()) return false;
    if (unavailable()) return true;
    return fields().some((field) => field.disables) || (opts.beside ? opts.beside().some((field) => field.holds) : false);
  }

  function blocker() {
    return disabled() || blockedBy() ? null : fields().find((field) => field.holds) || null;
  }

  function refresh() {
    button.disabled = disabled();
    const field = blocker();
    const held = !!field;
    const blocked = blockedBy();
    const why = unavailable();
    button.classList.toggle("shows-problem", held || !!blocked);
    fadeShown(button.querySelector(".btn-problem, .held-dot"), held);
    const reason = blocked || (held ? (opts.reason ? opts.reason(field) : "Correct the field first.") : why);
    if (reason) button.title = reason;
    else if (ownTitle === null) button.removeAttribute("title");
    else button.title = ownTitle;
  }

  button.addEventListener(
    "click",
    (event) => {
      const blocked = blockedBy();
      const field = blocker();
      if (!blocked && !field) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (blocked) {
        if (opts.onBlocked) opts.onBlocked(blocked);
        return;
      }
      if (opts.beforeReveal) opts.beforeReveal(field);
      field.reveal();
    },
    true
  );

  fields().forEach((field) => field.onChange(refresh));
  refresh();
  return { refresh };
}

/**
 * The WebUI's dialog: a themed modal that stacks above any dialog already open, so a confirmation opens
 * over the dialog that asked for it. Escape or a click outside closes only the top one, and focus goes back nowhere
 * when it closes. It opens inside the first showing element marked `data-dialog-host` (on the main page, the fullscreen
 * stage) so it shows in fullscreen.
 */
let dialogCounter = 0;
function openDialog({ content, labelledBy, role, onClose }) {
  const dialog = document.createElement("dialog");
  dialog.className = "app-dialog";
  if (labelledBy) dialog.setAttribute("aria-labelledby", labelledBy);
  if (role) dialog.setAttribute("role", role);
  dialog.append(content);
  // The first host that is showing: a dialog inside a hidden view, such as admin behind duplicate review, would leave the
  // page inert with nothing to answer.
  const host = [...document.querySelectorAll("[data-dialog-host]")].find((el) => !el.closest("[hidden]"));
  (host || document.body).append(dialog);
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    if (dialog.open && dialog.close) dialog.close();
    dialog.remove();
    if (onClose) onClose(result);
    placeAllTips();
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close(false);
  });
  // The dialog's content fills its box, so a click whose target is the dialog itself landed on the backdrop.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close(false);
  });
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  return { dialog, close };
}

function dialogButton(label, className, type) {
  const button = document.createElement("button");
  button.type = type || "button";
  button.className = className ? `btn ${className}` : "btn";
  const text = document.createElement("span");
  text.className = "btn-label";
  text.textContent = label;
  button.append(text);
  return button;
}

/**
 * Asks before an action. Cancel starts focused, so Enter never confirms by default; the confirming button names the
 * action, such as a red Delete.
 */
function confirmDialog({ message, confirmLabel, danger }) {
  return new Promise((resolve) => {
    const body = document.createElement("div");
    body.className = "dialog-body";
    const text = document.createElement("p");
    text.className = "dialog-message";
    text.id = `dialog-message-${++dialogCounter}`;
    text.textContent = message;
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const cancel = dialogButton("Cancel");
    const confirm = dialogButton(confirmLabel || "OK", danger ? "btn-danger" : "");
    const spacer = document.createElement("span");
    spacer.className = "dialog-spacer";
    actions.append(spacer, cancel, confirm);
    body.append(text, actions);
    const { close } = openDialog({ content: body, labelledBy: text.id, role: "alertdialog", onClose: (result) => resolve(!!result) });
    cancel.addEventListener("click", () => close(false));
    confirm.addEventListener("click", () => close(true));
    cancel.focus();
  });
}

/**
 * A dialog with one name field that uses the validation pattern, Save disabled while the name is empty or has another
 * problem, such as a taken name, and an optional Delete that asks first in a dialog stacked above. `deleteLabel`
 * renames Delete, in the dialog and in its confirmation, for an action that deletes nothing, such as removing a source.
 * `extra(body)` can add fields after the name.
 */
function nameDialog({ title, label, value, check, onSave, deleteMessage, onDelete, deleteLabel, extra, saveLabel, inputType, onClose }) {
  const id = `dialog-field-${++dialogCounter}`;
  const form = document.createElement("form");
  form.className = "dialog-body";
  form.noValidate = true;
  const heading = document.createElement("h3");
  heading.id = `${id}-title`;
  heading.textContent = title;
  const labelEl = document.createElement("label");
  labelEl.htmlFor = id;
  labelEl.textContent = label;
  const wrap = document.createElement("span");
  wrap.className = "vfield";
  const input = document.createElement("input");
  input.className = "ctl";
  input.type = inputType || "text";
  input.id = id;
  input.autocomplete = "off";
  wrap.append(input, iconSpan("error", "vfield-icon"));
  form.append(heading, labelEl, wrap);
  if (extra) extra(form);
  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  const spacer = document.createElement("span");
  spacer.className = "dialog-spacer";
  const cancel = dialogButton("Cancel");
  const save = dialogButton(saveLabel || "Save", "", "submit");
  save.append(iconSpan("error", "btn-problem"));
  if (onDelete) {
    const remove = dialogButton(deleteLabel || "Delete", "btn-danger");
    remove.addEventListener("click", async () => {
      if (await confirmDialog({ message: deleteMessage(), confirmLabel: deleteLabel || "Delete", danger: true })) {
        onDelete();
        close();
      }
    });
    actions.append(remove);
  }
  actions.append(spacer, cancel, save);
  form.append(actions);

  const field = new ValidatedField(input, check);
  const { close } = openDialog({
    content: form,
    labelledBy: heading.id,
    onClose: (result) => {
      field.dispose();
      if (onClose) onClose(!!result);
    }
  });
  field.reset(value || "");
  holdAction(save, () => [field], { beside: () => [field] });
  // `onSave` answering false keeps the dialog open, as for a value the server refused, which `check` then flags.
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (field.holds) return;
    if (onSave(input.value.trim(), form) === false) {
      field.update();
      return;
    }
    close(true);
  });
  cancel.addEventListener("click", () => close(false));
  setTimeout(() => {
    input.focus();
    input.select();
  }, 0);
  return { close, form, field };
}

/** A notice: something the user must see, with one OK. */
function noticeDialog({ title, message }) {
  // A notice whose text is already open doesn't open again, so a failure that repeats, such as a missing photo under
  // Autoplay or a press that fails the same way, doesn't stack notices.
  if ([...document.querySelectorAll("dialog.app-dialog .dialog-message")].some((text) => text.textContent === message)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const body = document.createElement("div");
    body.className = "dialog-body";
    const text = document.createElement("p");
    text.className = "dialog-message";
    text.id = `dialog-message-${++dialogCounter}`;
    text.textContent = message;
    if (title) {
      const heading = document.createElement("h3");
      heading.textContent = title;
      body.append(heading);
    }
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const spacer = document.createElement("span");
    spacer.className = "dialog-spacer";
    const ok = dialogButton("OK");
    actions.append(spacer, ok);
    body.append(text, actions);
    const { close } = openDialog({ content: body, labelledBy: text.id, role: "alertdialog", onClose: () => resolve() });
    ok.addEventListener("click", () => close(true));
    ok.focus();
    // The notifications list keeps every notice too, so one closed too quickly can be read again.
    if (activeNotifications) activeNotifications.record({ text: message, detail: title || "" });
  });
}

/** "Hide mockup notes": one option, kept on this device, for every page that offers it. */
function initHideMock() {
  const box = document.getElementById("mock-hide-notes");
  const apply = () => document.documentElement.classList.toggle("hide-mock", store.get("mock.hideNotes", false));
  if (box) {
    box.checked = store.get("mock.hideNotes", false);
    box.addEventListener("change", () => {
      store.set("mock.hideNotes", box.checked);
      apply();
    });
  }
  apply();
}

/**
 * A dropdown gives up focus right after a pick, as the app's do, so the next key isn't the dropdown's. The listener
 * runs as the change bubbles to the page, after each dropdown's own change handlers.
 */
function blurDropdownsAfterPick() {
  document.addEventListener("change", (event) => {
    if (event.target.tagName === "SELECT") event.target.blur();
  });
}

/**
 * Menus: one look for the Selection actions menu and every context menu. A menu's items come in groups with a rule
 * between them. Each item is { icon, label, run, danger, reason }: its icon at its left, red for an action that
 * deletes, and disabled while it has a reason it can't act, which is its tooltip. A menu lists every item it can have,
 * in order, and an item that doesn't apply to what the menu acts on is false and left out, as is a group left empty.
 * A pick closes the menu, then runs the item.
 */
const menuItem = (icon, label, run, options = {}) => ({ icon, label, run, ...options });
function fillMenu(menu, groups, close) {
  menu.textContent = "";
  groups.map((group) => (group || []).filter(Boolean)).filter((group) => group.length).forEach((group, index) => {
    if (index) menu.append(Object.assign(document.createElement("hr"), { className: "menu-rule" }));
    group.forEach(({ icon, label, run, danger, reason }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = danger ? "menu-item menu-danger" : "menu-item";
      button.disabled = !!reason;
      if (reason) button.title = reason;
      button.append(iconSpan(icon), label);
      button.addEventListener("click", () => {
        close();
        run();
      });
      menu.append(button);
    });
  });
  return menu.childElementCount > 0;
}

/** Copies text and says so in a Your actions popup, with `detail`, such as the file's name, on its second line. */
function copyText(text, message, detail = "", key = "copy") {
  navigator.clipboard?.writeText(text).catch(() => {});
  activeNotifications?.notify({ kind: "actions", text: message, detail, key });
}

// Below and to the right of the point, or on its other side where the menu would cross the window's edge, and kept
// 8 px inside the window.
function placeAtPoint(menu, x, y) {
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const left = x + width + 8 > window.innerWidth ? x - width : x;
  const top = y + height + 8 > window.innerHeight ? y - height : y;
  menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
}

/**
 * The context menu. A page mounts it, in the stage on the main page so it shows in fullscreen, and from then on the
 * browser's own menu is off on the page, except in text fields, which keep it for copy, paste, and spell check. Each
 * surface with a menu is added by its selector, with `groupsFor(el)` answering its groups, or nothing while it has no
 * menu. `groupsFor` also gets the point the menu opens at, for a surface whose menu depends on where it was pressed,
 * such as the scrub bar's. A mouse's right-click anywhere on a surface, its buttons included, opens its menu at the
 * pointer, and a right-click where no menu exists opens nothing. A long press with a finger or a pen opens it where the
 * press began, except on a button, a drag handle, a loop marker, or the rating stars, so buttons stay free for their
 * tooltips and handles for their drags; a surface may name buttons that are part of it, such as a category's name.
 * Options:
 * - `except`: parts of the surface that open nothing, such as the player's controls.
 * - `pressOn`: buttons in the surface that a long press still opens its menu on.
 * - `mark`: false, or a test of the element, to leave out the highlight on the element the menu acts on.
 * - `onOpen(el)` and `onClose(el, byUser)`, run as the menu opens on the surface and as it closes, however it closes;
 *   `byUser` is true for a close the user made: a pick, a press outside, or Escape.
 * The innermost surface under the pointer wins. One menu shows at a time. It closes on a pick, a press outside, which
 * still does what it does, Escape, before anything else Escape would close, a scroll, a resize, and the page hiding.
 */
const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE = 8;
const contextMenu = (() => {
  const menu = document.createElement("div");
  menu.id = "context-menu";
  menu.className = "menu context-menu";
  menu.hidden = true;
  const surfaces = [];
  const style = document.createElement("style");
  let mounted = false;
  let shown = null;
  // The kind of pointer that last pressed, so a right-click a long press sends, as Chrome on Android does, opens
  // nothing of its own.
  let pressPointer = "mouse";
  let press = null;
  let swallowClick = false;

  // Text fields: textareas and the inputs that take typed text, so a date field blocks it too.
  const takesText = (el) =>
    el?.tagName === "TEXTAREA" || (el?.tagName === "INPUT" && ["text", "search", "url", "tel", "email", "password", "number"].includes(el.type));
  // The innermost surface at `target`, or null where none is or the surface leaves that part out. For a long press,
  // also null on a button, a drag handle, or the rating stars, unless the surface opens its menu there.
  function surfaceAt(target, pressing) {
    for (let el = target; el && el !== document.documentElement; el = el.parentElement) {
      const surface = surfaces.find((s) => el.matches(s.selector));
      if (!surface) continue;
      const left = surface.except && target.closest(surface.except);
      if (left && el.contains(left)) return null;
      const held = pressing && target.closest("button, .drag-handle, .rating, .panel-handle, .loop-mark");
      if (held && el.contains(held) && !held.matches(surface.pressOn || "*:not(*)")) return null;
      return { surface, el };
    }
    return null;
  }
  function open(surface, el, x, y) {
    close();
    const groups = surface.groupsFor(el, x, y);
    if (!groups || !fillMenu(menu, groups, () => close(true))) return;
    menu.hidden = false;
    placeAtPoint(menu, x, y);
    const marked = surface.mark === false ? null : typeof surface.mark === "function" && !surface.mark(el) ? null : el;
    marked?.classList.add("is-menu-target");
    shown = { surface, el, marked };
    surface.onOpen?.(el);
  }
  function close(byUser = false) {
    if (!shown) return;
    const { surface, el, marked } = shown;
    shown = null;
    menu.hidden = true;
    marked?.classList.remove("is-menu-target");
    surface.onClose?.(el, byUser);
  }
  function cancelPress() {
    clearTimeout(press?.timer);
    press = null;
  }

  document.addEventListener("contextmenu", (event) => {
    if (!mounted || takesText(event.target)) return;
    event.preventDefault();
    if (pressPointer !== "mouse" || menu.contains(event.target)) return;
    const hit = surfaceAt(event.target, false);
    if (hit) open(hit.surface, hit.el, event.clientX, event.clientY);
  });
  document.addEventListener("pointerdown", (event) => {
    pressPointer = event.pointerType;
    // A press that ended without a click, as some long presses do, leaves no click to swallow.
    swallowClick = false;
    if (shown && !menu.contains(event.target)) close(true);
    // A second finger cancels the press, and starts none of its own.
    cancelPress();
    if (!mounted || !event.isPrimary || event.pointerType === "mouse") return;
    const hit = surfaceAt(event.target, true);
    if (!hit) return;
    const x = event.clientX;
    const y = event.clientY;
    press = { x, y, id: event.pointerId };
    press.timer = setTimeout(() => {
      press = null;
      // The click the press ends with is used up, so it never also plays, toggles, or dismisses what it was on.
      swallowClick = true;
      open(hit.surface, hit.el, x, y);
    }, LONG_PRESS_MS);
  }, true);
  document.addEventListener("pointermove", (event) => {
    if (press && event.pointerId === press.id && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= LONG_PRESS_MOVE) cancelPress();
  }, true);
  // Lifting first cancels it, and so does a scroll the browser takes over, which cancels the pointer.
  ["pointerup", "pointercancel"].forEach((type) => document.addEventListener(type, cancelPress, true));
  document.addEventListener("click", (event) => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (!shown || event.key !== "Escape" || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close(true);
  }, true);
  window.addEventListener("scroll", (event) => {
    if (shown && !menu.contains(event.target)) close();
  }, true);
  window.addEventListener("resize", () => close());
  document.addEventListener("visibilitychange", () => document.hidden && close());
  menu.addEventListener("contextmenu", (event) => event.preventDefault());

  return {
    mount(host) {
      host.append(menu);
      document.head.append(style);
      mounted = true;
    },
    // A surface shows no callout of the browser's own on a long press, and on a touch screen selects no text under the
    // finger; with a mouse, its text still selects.
    add(selector, groupsFor, options = {}) {
      surfaces.push({ selector, groupsFor, ...options });
      style.textContent += `${selector} { -webkit-touch-callout: none; }\n@media (hover: none) { ${selector} { -webkit-user-select: none; user-select: none; } }\n`;
    },
    close: () => close(),
    /** The surface element the menu is open on, or null. */
    openOn: () => shown?.el || null,
    contains: (el) => menu.contains(el)
  };
})();

/**
 * Notifications, which replace the status line:
 * - Lasting states, such as Reconnecting…, show as one indicator on the player: the first active one in
 *   `NOTIFY_LASTING_ORDER`. The list shows every active one, with its full text, under Now, on the main page and in
 *   the admin view alike. A state with an `onTap`, such as the update notice, takes a tap on the indicator and on its
 *   Now row; the indicator's tap doesn't reach the player.
 * - One-off messages pop up briefly, as the Settings tab's Notifications section allows, by kind.
 * - The bell, on the player or at the end of the admin view's bar, opens the list of recent messages: every one-off message,
 *   whether it popped up or not, and every notice the in-app dialog showed, each with its time, "HH:MM" today and
 *   "MM-DD HH:MM" for another day, or with seconds while Show seconds is on. Its badge counts the unread messages: those
 *   that didn't pop up since the list was last open. The list keeps the last 50 on the device, with their read state,
 *   across reloads and between the main page and the admin view, and Clear empties it.
 * Errors and anything that needs an answer stay in the in-app dialog, and field problems stay in their fields.
 */
const NOTIFY_KINDS = {
  actions: "check_circle",
  devices: "devices",
  refresh: "autorenew",
  skips: "fast_forward",
  connection: "cloud_done",
  error: "error"
};
const NOTIFY_DEFAULTS = {
  popups: true,
  kinds: { actions: true, devices: true, refresh: true, skips: true, connection: true },
  position: "bottom-center",
  fullscreen: true,
  seconds: 5
};
// The lasting states' precedence order: the indicator shows the first active one.
const NOTIFY_LASTING_ORDER = ["reconnecting", "update", "incompatible", "nolibrary", "loading", "refresh"];
const NOTIFY_KEEP = 50;
const POPUPS_AT_ONCE = 3;
let activeNotifications = null;

function notifySettings() {
  const saved = store.get("notify", {}) || {};
  return { ...NOTIFY_DEFAULTS, ...saved, kinds: { ...NOTIFY_DEFAULTS.kinds, ...(saved.kinds || {}) } };
}

// A message as the device keeps it, newest first: without the highlight, which lasts only while the list is open.
const keptFields = ({ kind, icon, text, detail, level, time, unread }) => ({ kind, icon, text, detail, level, time, unread: !!unread });

// `listHost` holds the list: on the main page the stage, so the list shows in fullscreen. `inFullscreen` tells whether the
// player is in fullscreen, where popups show only while Show in fullscreen is on. `onClose` runs whenever the list
// closes, so the player's controls, which stay while it is open, can start their countdown again.
function initNotifications({ button, host, indicator, listHost = document.body, indicatorHidden = () => false, inFullscreen = () => false, onSettings, onClose, instant = false }) {
  let settings = notifySettings();
  let showSeconds = store.get("notify.showSeconds", false) === true;
  const entries = store.get("notify.recent", []).map(keptFields);
  const lasting = new Map();
  let listOpen = false;
  // The lasting state the indicator shows, for its tap.
  let indicated = null;
  const badge = button.querySelector(".notify-badge");
  const unreadCount = () => entries.filter((entry) => entry.unread).length;
  const keep = () => store.set("notify.recent", entries.map(keptFields));

  const list = document.createElement("section");
  list.className = "notify-list";
  list.id = "notify-list";
  list.hidden = true;
  list.innerHTML =
    '<div class="notify-head"><h2>Notifications</h2>' +
    '<button class="btn btn-small" type="button" data-act="clear">Clear</button>' +
    '<button class="icon-btn" type="button" data-act="close" aria-label="Close" title="Close"><span class="material-symbol-icon">close</span></button></div>' +
    '<div class="notify-scroll themed-scrollbar">' +
    '<div data-part="now" hidden><h3 class="notify-group-title">Now</h3><ul class="notify-entries"></ul></div>' +
    '<div data-part="recent"><h3 class="notify-group-title">Recent</h3><ul class="notify-entries"></ul><p class="notify-empty">No notifications yet.</p></div>' +
    "</div>" +
    '<div class="notify-foot"><button class="btn btn-small" type="button" data-act="settings"><span class="material-symbol-icon">settings</span>Notification settings</button></div>';
  hydrateIcons(list);
  listHost.append(list);
  const part = (name) => list.querySelector(`[data-part="${name}"]`);
  const act = (name) => list.querySelector(`[data-act="${name}"]`);
  if (!onSettings) act("settings").parentElement.hidden = true;

  // The entry or popup each row shows, for its menu.
  const shownEntry = new WeakMap();
  function entryRow(entry) {
    const { icon, text, detail, time, kind, level, highlight, onTap } = entry;
    const row = document.createElement("li");
    shownEntry.set(row, entry);
    row.className = "notify-entry";
    row.classList.toggle("is-error", kind === "error");
    row.classList.toggle("is-warning", level === "warning");
    row.classList.toggle("is-unread", !!highlight);
    if (onTap) {
      row.classList.add("is-action");
      row.addEventListener("click", () => onTap());
    }
    const label = document.createElement("span");
    label.className = "notify-text";
    label.textContent = text;
    const when = document.createElement("span");
    when.className = "notify-time";
    when.textContent = time ? whenText(time, showSeconds) : "";
    row.append(iconSpan(icon), label, when);
    if (detail) {
      const more = document.createElement("span");
      more.className = "notify-detail";
      more.textContent = detail;
      row.append(more);
    }
    return row;
  }

  function activeLasting() {
    return NOTIFY_LASTING_ORDER.filter((id) => lasting.has(id)).map((id) => ({ id, ...lasting.get(id) }));
  }

  function renderList() {
    const now = activeLasting();
    part("now").hidden = now.length === 0;
    part("now").querySelector("ul").replaceChildren(...now.map((info) =>
      entryRow({ icon: info.icon, text: info.progress ? `${info.title} ${info.progress}` : info.title, detail: info.detail, level: info.warning ? "warning" : "", lasting: true, onTap: info.onTap })));
    const recent = part("recent");
    recent.querySelector("ul").replaceChildren(...entries.map(entryRow));
    recent.querySelector(".notify-group-title").hidden = entries.length === 0;
    recent.querySelector(".notify-empty").hidden = entries.length > 0 || now.length > 0;
    act("clear").disabled = entries.length === 0;
  }

  function renderBadge() {
    const unread = unreadCount();
    badge.hidden = unread === 0;
    badge.textContent = unread > 9 ? "9+" : String(unread);
    button.classList.toggle("has-unread", unread > 0);
    const label = unread ? `Notifications, ${unread} unread` : "Notifications";
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  // Under the bell, lined up with its left edge when the bell is in the left half of the screen and its right edge otherwise.
  function placeList() {
    const anchor = button.getBoundingClientRect();
    const width = list.offsetWidth || Math.min(380, window.innerWidth - 16);
    const left = anchor.left < window.innerWidth / 2 ? anchor.left : anchor.right - width;
    list.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
    list.style.top = `${Math.round(anchor.bottom + 6)}px`;
    list.style.maxHeight = `${Math.max(220, Math.round(window.innerHeight - anchor.bottom - 18))}px`;
  }

  function openList() {
    listOpen = true;
    list.hidden = false;
    button.classList.add("is-open");
    entries.forEach((entry) => {
      entry.highlight = entry.unread;
      entry.unread = false;
    });
    keep();
    renderBadge();
    renderList();
    placeList();
  }

  // Closing the list, however it closes, leaves focus on the page rather than on a control it hides.
  function closeList() {
    if (!listOpen) return;
    listOpen = false;
    if (list.contains(document.activeElement)) document.activeElement.blur();
    list.hidden = true;
    button.classList.remove("is-open");
    entries.forEach((entry) => (entry.highlight = false));
    onClose?.();
  }

  button.addEventListener("click", () => (listOpen ? closeList() : openList()));
  act("close").addEventListener("click", () => closeList());
  act("clear").addEventListener("click", () => {
    entries.length = 0;
    keep();
    renderList();
  });
  // The indicator takes a tap only while it shows a state with an `onTap`, and the tap goes no further, so the player
  // neither shows nor hides its controls nor starts a pick.
  indicator?.addEventListener("click", (event) => {
    if (!indicated?.onTap) return;
    event.stopPropagation();
    indicated.onTap();
  });
  act("settings").addEventListener("click", () => {
    closeList();
    onSettings?.();
  });
  // A press outside closes the list, and Escape closes it before anything else it would close. A menu opened from the
  // list keeps it open while it is used.
  document.addEventListener("pointerdown", (event) => {
    if (listOpen && !list.contains(event.target) && !button.contains(event.target) && !contextMenu.contains(event.target)) closeList();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (!listOpen || event.key !== "Escape" || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    event.stopPropagation();
    closeList();
    // Escape takes focus off the bell too, leaving it on the page.
    if (button.contains(document.activeElement)) document.activeElement.blur();
  }, true);
  window.addEventListener("resize", () => listOpen && placeList());

  // ---- Popups ----
  const shownToasts = () => [...host.children].filter((toast) => !toast.classList.contains("is-leaving"));
  function dismiss(toast, now = false) {
    if (toast.classList.contains("is-leaving")) return;
    clearTimeout(toast.timer);
    toast.classList.add("is-leaving");
    setTimeout(() => toast.remove(), instant || now ? 0 : 160);
  }
  function resume(toast) {
    if (!toast.remaining || toast.hover || toast.menuOpen) return;
    toast.started = Date.now();
    toast.running = true;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => dismiss(toast), toast.remaining);
  }
  // Takes off only the time since the countdown last ran.
  function pause(toast) {
    if (!toast.remaining || !toast.running) return;
    toast.running = false;
    clearTimeout(toast.timer);
    toast.remaining = Math.max(800, toast.remaining - (Date.now() - toast.started));
  }
  function newToast(key) {
    const toast = document.createElement("div");
    toast.className = "toast";
    if (key) toast.dataset.key = key;
    toast.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      toast.hover = true;
      pause(toast);
    });
    toast.addEventListener("pointerleave", () => {
      if (!toast.hover) return;
      toast.hover = false;
      resume(toast);
    });
    // A swipe to either side on a touch screen dismisses it.
    toast.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" || event.target.closest("button")) return;
      const startX = event.clientX;
      let dx = 0;
      const move = (e) => {
        dx = e.clientX - startX;
        toast.style.transition = "none";
        toast.style.transform = `translateX(${dx}px)`;
        toast.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 220));
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        toast.style.transition = "";
        if (Math.abs(dx) > 64) return void dismiss(toast, true);
        toast.style.transform = "";
        toast.style.opacity = "";
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });
    return toast;
  }
  function showToast({ icon, text, detail, level }, key) {
    // A popup with the same key, such as a second favorite change, replaces the one showing and starts its time over.
    let toast = key ? shownToasts().find((shown) => shown.dataset.key === key) : null;
    if (!toast) {
      toast = newToast(key);
      toast.classList.toggle("is-warning", level === "warning");
      host.append(toast);
      // The cap never closes a warning: it closes the oldest popups that aren't one.
      const shown = shownToasts();
      shown.filter((old) => !old.classList.contains("is-warning"))
        .slice(0, Math.max(0, shown.length - POPUPS_AT_ONCE))
        .forEach((old) => dismiss(old, true));
    }
    toast.classList.toggle("is-warning", level === "warning");
    const words = document.createElement("div");
    words.className = "toast-text";
    const title = document.createElement("div");
    title.textContent = text;
    words.append(title);
    if (detail) {
      const more = document.createElement("div");
      more.className = "toast-detail";
      more.textContent = detail;
      words.append(more);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "icon-btn icon-btn-small";
    close.setAttribute("aria-label", "Dismiss");
    close.title = "Dismiss";
    close.append(iconSpan("close"));
    close.addEventListener("click", () => dismiss(toast));
    toast.replaceChildren(iconSpan(icon), words, close);
    shownEntry.set(toast, { text, detail });
    // A warning stays until it is closed.
    clearTimeout(toast.timer);
    toast.running = false;
    toast.remaining = level === "warning" ? 0 : settings.seconds * 1000;
    resume(toast);
    return toast;
  }

  // An entry's menu, and a popup's: Copy text, which copies its detail too, on its own line, and Dismiss, which removes
  // that one. A lasting state stays while it lasts, so its entry has no Dismiss. A popup holds its time while its menu
  // is open, as it does while pointed at.
  const copyEntry = ({ text, detail }) => menuItem("content_copy", "Copy text", () => copyText(detail ? `${text}\n${detail}` : text, "Text copied."));
  contextMenu.add(".notify-entry", (row) => {
    const entry = shownEntry.get(row);
    return entry && [[
      copyEntry(entry),
      !entry.lasting && menuItem("close", "Dismiss", () => {
        if (entries.includes(entry)) entries.splice(entries.indexOf(entry), 1);
        keep();
        renderBadge();
        renderList();
      })
    ]];
  });
  contextMenu.add(".toast", (toast) => [[copyEntry(shownEntry.get(toast)), menuItem("close", "Dismiss", () => dismiss(toast))]], {
    onOpen: (toast) => {
      toast.menuOpen = true;
      pause(toast);
    },
    onClose: (toast) => {
      toast.menuOpen = false;
      resume(toast);
    }
  });

  // In time order, newest first, so a message from an earlier day goes below today's.
  function add(entry) {
    const at = entries.findIndex((old) => old.time <= entry.time);
    entries.splice(at < 0 ? entries.length : at, 0, entry);
    if (entries.length > NOTIFY_KEEP) entries.length = NOTIFY_KEEP;
    keep();
    renderBadge();
    if (listOpen) renderList();
  }

  /** A one-off message: it pops up if its kind is on, and the list keeps it either way. */
  // While three warnings show, there is no room for a new popup, unless it replaces one with the same key.
  function hasRoom(key) {
    const shown = shownToasts();
    return shown.some((toast) => toast.dataset.key === key) || shown.filter((toast) => toast.classList.contains("is-warning")).length < POPUPS_AT_ONCE;
  }

  // `icon` replaces the kind's where the kind's would mislead, such as a failure of a kind whose icon reads as success.
  // `popup: false` adds the message to the list only, as an automatic refresh with no library changes does, and
  // `unread` says whether the badge then counts it.
  function notify({ kind, text, detail = "", key = "", level = "", icon = "", popup = true, unread = true }) {
    const entry = { kind, text, detail, level, icon: icon || (level === "warning" ? "warning" : NOTIFY_KINDS[kind]), time: Date.now(), unread: false };
    const toastKey = key || kind + ":" + text;
    const pops = popup && settings.popups && !!settings.kinds[kind] && !listOpen && (settings.fullscreen || !inFullscreen()) && hasRoom(toastKey);
    if (!pops && !listOpen) entry.unread = popup || unread;
    add(entry);
    if (pops) showToast(entry, toastKey);
    // While the list is open nothing pops up, so a popup showing with this key would now be out of date: it closes,
    // and the list shows the new message.
    else if (listOpen) shownToasts().filter((toast) => toast.dataset.key === toastKey).forEach((toast) => dismiss(toast));
    return entry;
  }

  /**
   * A message the user has already seen elsewhere, such as a notice, kept in the list only. `time` places one from
   * earlier, such as the Mockup tab's message from yesterday.
   */
  function record({ kind = "error", text, detail = "", time = Date.now() }) {
    add({ kind, text, detail, level: "", icon: NOTIFY_KINDS[kind], time, unread: false });
  }

  function setLasting(id, info) {
    if (info) lasting.set(id, info);
    else lasting.delete(id);
    renderIndicator();
    if (listOpen) renderList();
  }

  function renderIndicator() {
    if (!indicator) return;
    const top = indicatorHidden() ? null : activeLasting()[0];
    indicated = top;
    indicator.hidden = !top;
    if (!top) return;
    indicator.dataset.state = top.id;
    indicator.classList.toggle("follows-controls", !!top.followsControls);
    indicator.classList.toggle("is-warning", !!top.warning);
    indicator.classList.toggle("takes-tap", !!top.onTap);
    const icon = iconSpan(top.icon, top.spin ? "spins" : "");
    // Its own box, so a long state ends in an ellipsis before the corner buttons.
    const label = document.createElement("span");
    label.className = "player-indicator-text";
    label.textContent = top.title;
    const parts = [icon, label];
    if (top.progress) parts.push(" ", top.progress);
    indicator.replaceChildren(...parts);
  }

  function applySettings() {
    host.dataset.pos = settings.position;
  }
  applySettings();
  renderBadge();

  activeNotifications = {
    notify,
    record,
    setLasting,
    renderIndicator,
    lasting: () => activeLasting(),
    /** Closes every popup, such as on entering fullscreen while Show in fullscreen is off. */
    dismissAll: () => shownToasts().forEach((toast) => dismiss(toast, true)),
    entries: () => entries.slice(),
    unread: unreadCount,
    toasts: shownToasts,
    listShown: () => listOpen,
    openList,
    closeList,
    getSettings: () => JSON.parse(JSON.stringify(settings)),
    updateSettings(change) {
      settings = { ...settings, ...change, kinds: { ...settings.kinds, ...(change.kinds || {}) } };
      store.set("notify", settings);
      applySettings();
    },
    /** Show seconds, kept on the device apart from the popup settings. */
    showSeconds: () => showSeconds,
    setShowSeconds(on) {
      showSeconds = on;
      store.set("notify.showSeconds", on);
      if (listOpen) renderList();
    },
    /** Shows where popups appear and for how long, without adding to the list. */
    preview() {
      return showToast({ icon: "notifications", text: "Popups show here.", detail: `For ${settings.seconds} seconds, unless you point at one or close it.` }, "preview");
    }
  };
  return activeNotifications;
}

/**
 * A library refresh as the mockup runs it, on the main page and in the admin view alike. Each step is a stage, its
 * percent, and the progress line that the bell's Now entry and the admin view's Library refresh card show under it,
 * with a real catalog's numbers: 49,455 files, 17,840 of them videos. The percent follows the count the line shows, so
 * a stage with two parts starts again at 0 with its second. Starting has no line, and neither has a stage with nothing
 * to do, such as durations with no video to scan, so "0 of 0" never shows.
 */
// "X of Y", both numbers grouped as the count line groups them, and the noun counted by Y.
const ofText = (done, total, noun) => `${done.toLocaleString()} of ${total.toLocaleString()} ${total === 1 ? noun : `${noun}s`}`;
const countStep = (stage, done, total, noun, lead = "") => ({ stage, percent: Math.round((done / total) * 100), line: lead + ofText(done, total, noun) });
const REFRESH_STEPS = [
  { stage: "Starting", percent: 0, line: "" },
  { stage: "Refreshing sources", percent: 20, line: "Source 1 of 3" },
  { stage: "Refreshing sources", percent: 45, line: `Source 2 of 3 · ${ofText(120, 400, "new file")}` },
  { stage: "Refreshing sources", percent: 80, line: "Source 3 of 3" },
  countStep("Sorting names", 1234, 49455, "file"),
  countStep("Fingerprinting files", 12000, 49455, "file", "Checking "),
  countStep("Fingerprinting files", 1234, 2000, "file"),
  countStep("Scanning durations", 12, 40, "video"),
  countStep("Scanning loudness", 12, 40, "video"),
  countStep("Generating thumbnails", 12000, 49455, "file"),
  countStep("Generating thumbnails", 120, 5000, "old thumbnail", "Removing ")
];
// The refresh's lasting state at a step: the player's indicator shows its stage and percent, and Now its line too.
const refreshLasting = ({ stage, percent, line }) => ({ icon: "autorenew", spin: true, title: `Library refresh: ${stage}`, progress: `(${percent}%)`, detail: line, followsControls: true });

// What a finished refresh changed, by the kind of run the main page's Mockup tab picks: "No changes" when nothing did,
// and otherwise only what did, the library's changes first, then any problems after " · ". The work done for new files,
// their fingerprints, durations, loudness, and thumbnails, goes unsaid, since "added" covers it.
const REFRESH_RUNS = {
  none: "No changes",
  changes: "12 added, 3 removed, 2 renamed, 1 moved",
  changed: "1 changed",
  problems: "12 added · 2 thumbnails failed",
  unmatched: "3 removed · 2 left unmatched",
  rescan: "Loudness rescanned: 3 changed",
  ffmpeg: "12 added · ffmpeg not found"
};
const refreshSummary = () => REFRESH_RUNS[store.get("mock.refreshRun", "none")] || REFRESH_RUNS.none;
// A failed refresh names the stage it stopped in. The error itself goes only to the server's log, since it can name a
// file or folder.
const REFRESH_FAILED = "Refreshing sources failed.";
// How a refresh ended, as the bell's message: finished with its summary, or failed, a warning that stays until closed.
const refreshFinished = () => ({ kind: "refresh", text: "Library refresh finished", detail: refreshSummary(), key: "refresh" });
const refreshFailed = () => ({ kind: "refresh", level: "warning", text: "Library refresh failed", detail: REFRESH_FAILED, key: "refresh" });

// Steps a refresh through REFRESH_STEPS, `wait` ms apart, handing each to `onStep`, then runs `onEnd`. `finish()` ends
// a run at once as finished, and `start()` cancels a run already going without `onEnd`, as a run the server stops says
// nothing.
function refreshRunner({ wait, onStep, onEnd }) {
  let timer = 0;
  let step = -1;
  function cancel() {
    clearTimeout(timer);
    step = -1;
  }
  function finish() {
    cancel();
    onEnd();
  }
  function advance() {
    step += 1;
    if (step >= REFRESH_STEPS.length) return void finish();
    onStep(REFRESH_STEPS[step]);
    timer = setTimeout(advance, wait);
  }
  return {
    start() {
      cancel();
      advance();
    },
    finish
  };
}
