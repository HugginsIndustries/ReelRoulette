import { describe, expect, it } from "vitest";
import { AMBIENT_KEY, AMBIENT_TUNING_KEY, DEFAULT_AMBIENT_TUNING, readAmbientTuning } from "../playback/ambient";
import {
  advanceAfterProblem,
  AUTO_PAUSE_KEY,
  boostLimitProblem,
  createSettings,
  manualTargetProblem,
  numberProblem,
  SHOW_SECONDS_KEY,
  TILE_NAMES_KEY,
  wholeNumberProblem
} from "../settings/settings";
import { STARTUP_THEME_KEY, THEME_KEY } from "../settings/theme";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";
import { profileValues } from "./profileFixtures";

/** The settings of a page whose profile keeps `saved`, with what it keeps now. */
function setup(saved: Record<string, unknown> = {}) {
  const { values, kept, take } = profileValues(saved);
  const settings = createSettings({ device: createDeviceStore(memoryStorage()), values });
  take();
  return { settings, kept };
}

describe("wholeNumberProblem", () => {
  it("takes a whole number in range, spaces around it included", () => {
    for (const text of ["1", "300", " 42 ", "007"]) {
      expect([text, wholeNumberProblem(text, 1, 300, "seconds")]).toEqual([text, null]);
    }
  });

  it("says what it takes for anything else, an emptied field included", () => {
    for (const text of ["0", "301", "", " ", "abc", "12abc", "1.5", "-5", "1e2", "+5"]) {
      expect([text, wholeNumberProblem(text, 1, 300, "seconds")]).toEqual([text, { message: "Use a whole number from 1 to 300 seconds." }]);
    }
  });
});

describe("advanceAfterProblem", () => {
  it("takes 1 to 3600 seconds", () => {
    expect(advanceAfterProblem("1")).toBeNull();
    expect(advanceAfterProblem("3600")).toBeNull();
    expect(advanceAfterProblem("0")).toEqual({ message: "Use a whole number from 1 to 3600 seconds." });
    expect(advanceAfterProblem("3601")).toEqual({ message: "Use a whole number from 1 to 3600 seconds." });
  });
});

describe("numberProblem", () => {
  it("takes a number in range, negative or decimal, spaces around it included", () => {
    for (const text of ["-50", "-10", "-23.5", " -18 ", "-010"]) {
      expect([text, numberProblem(text, -50, -10, "LUFS")]).toEqual([text, null]);
    }
  });

  it("says what it takes for anything else, an emptied field included", () => {
    for (const text of ["-51", "-9.9", "-5", "", " ", "abc", "-", "-18.", ".5", "−18", "-1e1", "+18"]) {
      expect([text, numberProblem(text, -50, -10, "LUFS")]).toEqual([text, { message: "Use a number from -50 to -10 LUFS." }]);
    }
  });
});

describe("loudness normalization's fields", () => {
  it("take a target from -50 to -10 LUFS, and a boost limit of a whole number from 0 to 24 dB", () => {
    expect([manualTargetProblem("-50"), manualTargetProblem("-10"), manualTargetProblem("-30.5")]).toEqual([null, null, null]);
    expect(manualTargetProblem("-9")).toEqual({ message: "Use a number from -50 to -10 LUFS." });
    expect([boostLimitProblem("0"), boostLimitProblem("24")]).toEqual([null, null]);
    for (const text of ["25", "2.5", "-1", ""]) {
      expect([text, boostLimitProblem(text)]).toEqual([text, { message: "Use a whole number from 0 to 24 dB." }]);
    }
  });
});

describe("createSettings", () => {
  it("has Auto-Pause at Responsive, or as the profile keeps it, and keeps each change", () => {
    expect(setup().settings.autoPauseMode.value).toBe("responsive");
    expect(setup({ [AUTO_PAUSE_KEY]: "sometimes" }).settings.autoPauseMode.value).toBe("responsive");

    const { settings, kept } = setup({ [AUTO_PAUSE_KEY]: "never" });
    expect(settings.autoPauseMode.value).toBe("never");
    settings.setAutoPauseMode("always");
    expect(settings.autoPauseMode.value).toBe("always");
    expect(kept.settings).toEqual({ [AUTO_PAUSE_KEY]: "always" });
  });
});

describe("createSettings' Appearance", () => {
  it("has the theme at System, and file names on tiles and seconds off, or as the profile keeps them, and keeps each change", () => {
    const fresh = setup().settings;
    const appearance = ({ theme, tileNames, showSeconds }: typeof fresh) => [theme.value, tileNames.value, showSeconds.value];
    expect(appearance(fresh)).toEqual(["system", false, false]);
    const unreadable = setup({ [THEME_KEY]: "sepia", [TILE_NAMES_KEY]: "yes", [SHOW_SECONDS_KEY]: 1 }).settings;
    expect(appearance(unreadable)).toEqual(["system", false, false]);

    const { settings, kept } = setup({ [THEME_KEY]: "light", [TILE_NAMES_KEY]: true, [SHOW_SECONDS_KEY]: true });
    expect(appearance(settings)).toEqual(["light", true, true]);
    settings.setTheme("dark");
    settings.setTileNames(false);
    settings.setShowSeconds(false);
    expect(appearance(settings)).toEqual(["dark", false, false]);
    expect(kept.settings).toEqual({ [THEME_KEY]: "dark", [TILE_NAMES_KEY]: false, [SHOW_SECONDS_KEY]: false });
  });

  it("has the startup theme until the profile's values are read, and keeps each theme the profile saves as the next one, not a preview", () => {
    const storage = memoryStorage({ [`rr_device.${STARTUP_THEME_KEY}`]: '"light"' });
    const { values, take } = profileValues({ [THEME_KEY]: "dark" });
    const settings = createSettings({ device: createDeviceStore(storage), values });
    expect(settings.theme.value).toBe("light");
    expect(storage.writtenKeys).toEqual([]);

    take();
    expect(settings.theme.value).toBe("dark");
    expect(storage.values.get(`rr_device.${STARTUP_THEME_KEY}`)).toBe('"dark"');
    settings.setTheme("system");
    expect([settings.theme.value, storage.values.get(`rr_device.${STARTUP_THEME_KEY}`)]).toEqual(["system", '"dark"']);
    values.kinds.settings.landed(values.kinds.settings.held.peek(), { id: null, unchanged: false });
    expect(storage.values.get(`rr_device.${STARTUP_THEME_KEY}`)).toBe('"system"');

    const unreadable = createSettings({ device: createDeviceStore(memoryStorage({ [`rr_device.${STARTUP_THEME_KEY}`]: '"sepia"' })), values: profileValues().values });
    expect(unreadable.theme.value).toBe("system");
  });
});

describe("createSettings' ambient mode", () => {
  it("is on, or as the profile keeps it, and keeps each change", () => {
    expect(setup().settings.ambient.value).toBe(true);
    expect(setup({ [AMBIENT_KEY]: "off" }).settings.ambient.value).toBe(true);

    const { settings, kept } = setup({ [AMBIENT_KEY]: false });
    expect(settings.ambient.value).toBe(false);
    settings.setAmbient(true);
    expect(settings.ambient.value).toBe(true);
    expect(kept.settings).toEqual({ [AMBIENT_KEY]: true });
  });

  it("changes the settings given, keeping the others, and Reset to defaults puts every one back", () => {
    const { settings, kept } = setup({ [AMBIENT_TUNING_KEY]: { blur: 40 } });
    expect(settings.ambientTuning.value).toEqual({ ...DEFAULT_AMBIENT_TUNING, blur: 40 });

    settings.setAmbientTuning({ rate: 2.5 });
    expect(settings.ambientTuning.value).toEqual({ ...DEFAULT_AMBIENT_TUNING, blur: 40, rate: 2.5 });
    expect(kept.settings[AMBIENT_TUNING_KEY]).toEqual({ blur: 40, rate: 2.5 });

    settings.resetAmbientTuning();
    expect(settings.ambientTuning.value).toEqual(DEFAULT_AMBIENT_TUNING);
    expect(readAmbientTuning(kept.settings[AMBIENT_TUNING_KEY])).toEqual(DEFAULT_AMBIENT_TUNING);
  });
});
