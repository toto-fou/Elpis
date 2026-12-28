// SPDX-License-Identifier: MIT
/** apps/core/test/skills-web-error-paths.test.ts — skills, web, charts and voice: failures that used to vanish are logged, expected ones stay quiet. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";

import { configFileOf } from "@elpis/config";

import { pruneCharts } from "../src/charts/moteur/cache";
import { slugFromSkillMd } from "../src/skills/bibliotheque";
import { voixDisponibles } from "../src/voice/client";
import { configVoix } from "../src/voice/config";
import { reecrireUrlLocale } from "../src/web/urls-publiques";

const warn = vi.fn();
const debug = vi.fn();
brancherJournal(() => ({ debug, info: vi.fn(), warn, error: vi.fn() }));

const dossier = mkdtempSync(join(tmpdir(), "elpis-core-errors-"));
afterEach(() => {
  warn.mockClear();
  debug.mockClear();
});
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

describe("charts cache", () => {
  it("pruning a folder that does not exist is expected and stays at debug level", () => {
    pruneCharts(join(dossier, "absent"), 5);
    expect(warn).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledWith(expect.stringContaining("[charts] cache prune"));
  });
  it("pruning a path that is a file is a real failure and warns", () => {
    const fichier = join(dossier, "file");
    writeFileSync(fichier, "x");
    pruneCharts(fichier, 5);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[charts] cache prune: Error"));
  });
});

describe("web public URLs", () => {
  it("an unparsable environment URL yields an empty rewrite without raising", () => {
    const req = { entete: () => undefined, hoteClient: undefined, schema: "http" };
    expect(reecrireUrlLocale("http://[::1", req)).toBe("");
  });
});

describe("skills", () => {
  it("a SKILL.md with no readable name gives an empty slug", () => {
    expect(slugFromSkillMd(new TextEncoder().encode("no frontmatter"))).toBe("");
  });
});

describe("voice", () => {
  it("an unreachable engine lists no voice and logs why", async () => {
    const cfg = {
      ...configVoix(configFileOf({})).tts,
      format: "piper-http" as const,
      endpoint_url: "http://127.0.0.1:1",
      timeout_sec: 0.5,
    };
    expect(await voixDisponibles(cfg)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[voice] voice list unavailable"));
  });
});
