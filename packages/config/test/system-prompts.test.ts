// SPDX-License-Identifier: MIT
/** packages/config/test/system-prompts.test.ts — a shipped prompt is read from its console version (user_db/systems) when one exists, never through a link. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { promptFolders, promptSource } from "../src/index";
import { calculerReglages } from "../src/reglages";

let root = "";

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-prompts-")));
  mkdirSync(path.join(root, "apps/core/systems"), { recursive: true });
  mkdirSync(path.join(root, "user_db/systems"), { recursive: true });
  writeFileSync(path.join(root, "apps/core/systems/CHATBOT_SYSTEM.md"), "Shipped\n");
  writeFileSync(path.join(root, "apps/core/systems/COMPRESSOR_SYSTEM.md"), "Shipped compressor\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("promptSource", () => {
  it("shipped prompts come with the code, their overrides are in the data folder", () => {
    expect(promptFolders("/code", "/data")).toEqual({
      shipped: "/code/apps/core/systems",
      overrides: "/data/user_db/systems",
    });
  });

  it("override when a regular file of that name exists; shipped file otherwise; a file elsewhere as given", () => {
    const folders = promptFolders(root, root);
    const shipped = path.join(folders.shipped, "CHATBOT_SYSTEM.md");
    expect(promptSource(shipped, folders)).toBe(shipped);
    writeFileSync(path.join(folders.overrides, "CHATBOT_SYSTEM.md"), "Edited\n");
    expect(promptSource(shipped, folders)).toBe(path.join(folders.overrides, "CHATBOT_SYSTEM.md"));
    const elsewhere = path.join(root, "mine.md");
    writeFileSync(path.join(folders.overrides, "mine.md"), "never used\n");
    expect(promptSource(elsewhere, folders)).toBe(elsewhere);
  });

  it("a link or a folder at the override's name is ignored: the shipped file is read", () => {
    const folders = promptFolders(root, root);
    writeFileSync(path.join(root, "outside.md"), "outside\n");
    symlinkSync(path.join(root, "outside.md"), path.join(folders.overrides, "CHATBOT_SYSTEM.md"));
    mkdirSync(path.join(folders.overrides, "COMPRESSOR_SYSTEM.md"));
    for (const name of ["CHATBOT_SYSTEM.md", "COMPRESSOR_SYSTEM.md"])
      expect(promptSource(path.join(folders.shipped, name), folders)).toBe(path.join(folders.shipped, name));
  });
});

describe("prompts of config.json", () => {
  it("the default prompts are the shipped files, replaced by their console versions", () => {
    const configPath = path.join(root, "config.json");
    const before = calculerReglages({ APP_CONFIG_PATH: configPath }, {}, root, configPath).reglages;
    expect([before.SYSTEM_PROMPT_DEFAULT, before.SYSTEM_PROMPT_COMPRESSOR]).toEqual([
      "Shipped\n",
      "Shipped compressor\n",
    ]);
    writeFileSync(path.join(root, "user_db/systems/CHATBOT_SYSTEM.md"), "Edited\n");
    const after = calculerReglages({ APP_CONFIG_PATH: configPath }, {}, root, configPath).reglages;
    expect(after.SYSTEM_PROMPT_DEFAULT_PATH).toBe(path.join(root, "user_db/systems/CHATBOT_SYSTEM.md"));
    expect([after.SYSTEM_PROMPT_DEFAULT, after.SYSTEM_PROMPT_COMPRESSOR]).toEqual([
      "Edited\n",
      "Shipped compressor\n",
    ]);
  });
});
