import { afterEach, describe, expect, it, vi } from "vitest";
import {
  actionBlock,
  createFieldReveal,
  createSettingField,
  EMPTY_FIELD,
  isFlagged
} from "../validation/fieldValidation";

afterEach(() => {
  vi.useRealTimers();
});

describe("field validation", () => {
  it("says a setting's field holds text it refuses while it's typed, until it's left or shows the value in use again", () => {
    const field = createSettingField({
      inUse: () => "10",
      problemOf: (text) => (/^\d+$/.test(text) ? null : { message: "Use a whole number." }),
      take: () => {}
    });
    expect(field.refused.value).toBe(false);
    field.input("1x");
    expect([field.refused.value, field.typed.value]).toEqual([true, false]);
    field.input("12");
    expect([field.refused.value, field.typed.value]).toEqual([false, true]);
    field.input("x");
    field.leave();
    expect(field.refused.value).toBe(false);
    field.input("x");
    field.show();
    expect(field.refused.value).toBe(false);
  });

  it("flags a problem, but never a field that may sit empty while it is empty", () => {
    expect(isFlagged(null)).toBe(false);
    expect(isFlagged({ message: "Use MM:SS, HH:MM:SS, or seconds." })).toBe(true);
    expect(isFlagged(EMPTY_FIELD)).toBe(false);
  });

  it("holds an action on its first field with a problem", () => {
    const problems = { name: null, min: null, max: { message: "Use seconds." }, flags: { message: "Change one." } };
    expect(actionBlock(["min", "name", "max", "flags"], problems)).toEqual({ disabled: false, heldBy: "max" });
    expect(actionBlock(["min", "name"], problems)).toEqual({ disabled: false, heldBy: null });
  });

  it("disables an action while a field that may sit empty is empty, even while another field has a problem", () => {
    const problems = { name: EMPTY_FIELD, min: { message: "Use seconds." } };
    expect(actionBlock(["min", "name"], problems)).toEqual({ disabled: true, heldBy: null });
  });

  it("disables an action for any problem in a field beside it, and is held only by a field elsewhere", () => {
    const taken = { name: { message: "Use a name no other preset has." }, min: { message: "Use seconds." } };
    expect(actionBlock(["name", "min"], taken, ["name"])).toEqual({ disabled: true, heldBy: null });
    const otherOnly = { name: null, min: { message: "Use seconds." } };
    expect(actionBlock(["name", "min"], otherOnly, ["name"])).toEqual({ disabled: false, heldBy: "min" });
  });

  it("runs the move attached for a field at once, each time it is asked, and none for a field without one", () => {
    const reveal = createFieldReveal<"min" | "max">();
    const moves: string[] = [];
    reveal.reveal("min");
    const detachMin = reveal.attach("min", () => moves.push("min"));
    reveal.attach("max", () => moves.push("max"));
    reveal.reveal("min");
    reveal.reveal("min");
    reveal.reveal("max");
    expect(moves).toEqual(["min", "min", "max"]);

    detachMin();
    reveal.reveal("min");
    expect(moves).toEqual(["min", "min", "max"]);
  });

  it("keeps a move attached since in place when an earlier one for the same field is removed", () => {
    const reveal = createFieldReveal<"min">();
    const moves: string[] = [];
    const detachFirst = reveal.attach("min", () => moves.push("first"));
    reveal.attach("min", () => moves.push("second"));
    detachFirst();
    reveal.reveal("min");
    expect(moves).toEqual(["second"]);
  });
});

describe("a setting's field", () => {
  /** A setting of 1 to 300, in use as `value`, with each one taken in `taken`. */
  function setup() {
    const kept = { value: 15, taken: [] as string[] };
    const field = createSettingField({
      inUse: () => String(kept.value),
      problemOf: (text) => (/^\d+$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= 300 ? null : { message: "Use 1 to 300." }),
      take(text) {
        kept.taken.push(text);
        kept.value = Number(text.trim());
      }
    });
    return { field, kept };
  }

  it("starts with the value in use, and takes nothing while it is typed, however long typing pauses", () => {
    vi.useFakeTimers();
    const { field, kept } = setup();
    expect([field.text.value, field.problem.value]).toEqual(["15", null]);

    for (const text of ["1", "12", "120"]) {
      field.input(text);
      vi.advanceTimersByTime(10_000);
    }
    expect([kept.taken, field.text.value]).toEqual([[], "120"]);
    field.leave();
    expect(kept.taken).toEqual(["120"]);
  });

  it("has a change typed while a valid value other than the one in use is, until it is taken or put back", () => {
    const { field } = setup();
    const typed = [field.typed.value];
    for (const step of [() => field.input("4"), () => field.input(""), () => field.input("42"), () => field.input("15"), () => field.input("42"), () => field.commit(), () => field.input("7"), () => field.show()]) {
      step();
      typed.push(field.typed.value);
    }
    expect(typed).toEqual([false, true, false, true, false, true, false, true, false]);
  });

  it("keeps the value in use when it is cleared, and shows it again once the field is left", () => {
    const { field, kept } = setup();
    field.input("1");
    field.input("");
    expect([field.text.value, isFlagged(field.problem.value)]).toEqual(["", true]);
    field.leave();
    expect([kept.taken, field.text.value, field.problem.value]).toEqual([[], "15", null]);
  });

  it("takes on Enter what was typed since, and nothing for a value that is not valid", () => {
    const { field, kept } = setup();
    field.commit();
    field.input("42");
    field.commit();
    field.commit();
    expect(kept.taken).toEqual(["42"]);
    field.input("abc");
    field.commit();
    expect([kept.taken, isFlagged(field.problem.value)]).toEqual([["42"], true]);
  });

  it("on leaving, takes a valid value and shows the value in use, or shows it again for one that is not valid", () => {
    const { field, kept } = setup();
    field.leave();
    expect(kept.taken).toEqual([]);

    field.input(" 007 ");
    field.leave();
    expect([kept.taken, field.text.value, field.problem.value]).toEqual([[" 007 "], "7", null]);

    field.input("abc");
    field.leave();
    expect([kept.taken, field.text.value, field.problem.value]).toEqual([[" 007 "], "7", null]);
    field.leave();
    expect(kept.taken).toEqual([" 007 "]);
  });

  it("shows the value in use again when asked, as after Reset to defaults, dropping what was typed", () => {
    const { field, kept } = setup();
    field.input("42");
    field.commit();
    field.input("abc");
    kept.value = 15;
    field.show();
    expect([field.text.value, field.problem.value]).toEqual(["15", null]);
    // What was typed before is gone, so leaving takes nothing.
    field.leave();
    expect(kept.taken).toEqual(["42"]);
  });
});
