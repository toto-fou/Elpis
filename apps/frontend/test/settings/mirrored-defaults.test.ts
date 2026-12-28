// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/mirrored-defaults.test.ts — the front mirrors the server's settings defaults (document.ts), the « System » dark mode reads the OS preference, and the tools switch default is the same in the chat. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src");
const read = (...p: string[]): string => readFileSync(join(SRC, ...p), "utf8");

describe("settings defaults on the front", () => {
  it("mirrors the automatic dark mode default and follows the system", () => {
    expect(read("features", "settings", "document.ts")).toContain("d.dark_mode_auto ??= false");
    const appearance = read("features", "settings", "appearance.ts");
    expect(appearance).toContain("prefers-color-scheme: dark");
    expect(appearance).toContain(
      "settings.value.dark_mode_auto ? prefersDark.value : !!settings.value.dark_mode",
    );
  });

  it.each(["voice_input_enabled", "voice_reply_enabled", "voice_reply_tools_enabled"])(
    "%s has its mirrored default",
    (key) => {
      expect(read("features", "settings", "document.ts")).toContain(`d.${key} ??= false`);
    },
  );

  it("the tools switch has the same default (on) in the settings and in the chat", () => {
    expect(read("features", "settings", "document.ts")).toContain("d.enable_mcp ??= true;");
    expect(read("features", "chat", "core", "generation.ts")).toContain(
      "const mcp = r.settings.value.enable_mcp !== false;",
    );
  });
});
