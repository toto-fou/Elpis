// SPDX-License-Identifier: MIT
/** apps/core/test/admin/voice-form-forms.test.ts — the forms the voice test and model list read from the console form, as `form -> outcome` rows. */
import { describe, expect, it } from "vitest";

import { configFileOf } from "@elpis/config";

import { ecartsVoix, fusionVoix } from "../../src/admin/voix";
import { configVoix } from "../../src/voice/config";

const saved = configVoix(configFileOf({}));

const stt = (form: unknown): Record<string, unknown> => ({ ...fusionVoix(saved, { stt: form }, "stt") });

describe("voice form fields: form -> outcome", () => {
  it("texts: trimmed, absent and null keep the saved value", () => {
    expect(stt({ model: "  m  " })["model"]).toBe("m");
    expect(stt({ model: null })["model"]).toBe(saved.stt.model);
    expect(stt({})["model"]).toBe(saved.stt.model);
    expect(() => stt({ model: 5 })).toThrow("stt.model doit être du texte");
    expect(stt({ endpoint_url: " http://h/ " })["endpoint_url"]).toBe("http://h");
  });

  it("verify: false, the words false and 0 refuse; anything else verifies", () => {
    const verify = (v: unknown): unknown => stt({ verify: v })["verify"];
    expect([false, "false", " FALSE ", "0", true, "yes", 0, 1, null].map(verify)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      saved.stt.verify,
    ]);
  });

  it("timeout: whole numbers and number text, clamped to 2..60 then capped at 30; the rest keeps the saved delay", () => {
    const delay = (v: unknown): unknown => stt({ timeout_sec: v })["timeout_sec"];
    // A boolean is no whole number: the saved delay stays.
    expect([5, "7", " 9 ", 1, 100, "abc", null, true].map(delay)).toEqual([
      5,
      7,
      9,
      2,
      30,
      saved.stt.timeout_sec,
      saved.stt.timeout_sec,
      saved.stt.timeout_sec,
    ]);
  });

  it("a section that is not an object is ignored; unsaved differences", () => {
    expect(stt("x")["model"]).toBe(saved.stt.model);
    expect(ecartsVoix(saved, { stt: { model: "other", verify: saved.stt.verify } })).toEqual(["stt.model"]);
    expect(ecartsVoix(saved, { enabled: "true" })).toEqual([]);
  });
});
