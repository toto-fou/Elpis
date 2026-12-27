// SPDX-License-Identifier: MIT
/** tools/test/features.test.ts — the map of the apps (tools/features.mts): it lists what the sources hold and nothing else, a path finds its member, an import its refusal, and ARCHITECTURE.md repeats it. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { APPS, placeOf, refusedBy } from "../features.mts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const APP_NAMES = Object.keys(APPS);
const stem = (name: string): string => name.replace(/\.[a-z]+$/, "");

describe("map of the apps", () => {
  it.each(APP_NAMES)(
    "%s: the map lists the folders and the root files of the source, nothing else",
    (app) => {
      const { src, containers = [], layers } = APPS[app]!;
      const list = (dir: string) => readdirSync(path.join(ROOT, dir), { withFileTypes: true });
      const entries = list(src).flatMap((e) =>
        containers.includes(e.name) ? list(`${src}/${e.name}`) : [e],
      );
      expect(layers.flatMap((l) => l.members).sort()).toEqual(
        [...new Set(entries.map((e) => e.name))].sort(),
      );
      // In the map, a dot tells a root file from a folder.
      expect(entries.filter((e) => e.isDirectory() === e.name.includes(".")).map((e) => e.name)).toEqual([]);
    },
  );

  it.each(APP_NAMES)("%s: no folder and root file share a name", (app) => {
    const names = APPS[app]!.layers.flatMap((l) => l.members.map(stem));
    expect(names.filter((n, k) => names.indexOf(n) !== k)).toEqual([]);
  });
});

describe("placeOf", () => {
  it.each([
    ["apps/core/src/turn/preparation.ts", "core", "turn", "engine", "apps/core/src/turn"],
    ["apps/core/src/secrets", "core", "secrets", "services", "apps/core/src/secrets"],
    ["apps/core/src/journal.ts", "core", "journal", "platform", null],
    ["apps/core/src/journal", "core", "journal", "platform", null],
    ["apps/core/src/main.js", "core", "main", "assembly", null],
    ["apps/core/src", "core", "index", "assembly", null],
    ["apps/toolhost/src/mcp/fs/code/index.ts", "toolhost", "mcp", "engine", "apps/toolhost/src/mcp"],
    [
      "apps/frontend/src/features/chat/page/types.ts",
      "web",
      "chat",
      "features",
      "apps/frontend/src/features/chat",
    ],
    [
      "apps/frontend/src/components/chat/A.vue",
      "web",
      "chat",
      "features",
      "apps/frontend/src/components/chat",
    ],
    ["apps/frontend/src/components/A11yAnnouncer.vue", "web", "A11yAnnouncer", "shell", null],
    ["apps/frontend/src/platform/i18n.ts", "web", "platform", "platform", "apps/frontend/src/platform"],
  ])("%s", (file, app, member, layerName, folder) => {
    expect(placeOf(file)).toMatchObject({ app, member, layerName, folder });
  });

  it("a member the map does not list has no layer", () => {
    expect(placeOf("apps/core/src/unlisted/a.ts")).toMatchObject({
      app: "core",
      member: "unlisted",
      layer: -1,
    });
    expect(placeOf("apps/frontend/src/features/unlisted/a.ts")).toMatchObject({ app: "web", layer: -1 });
    expect(placeOf("apps/core/src/unlisted.ts")).toMatchObject({ app: "core", layer: -1 });
  });

  it.each(["packages/db/src/a.ts", "apps/core/test/a.test.ts", "apps/core/scripts/a.ts", "tools/scope.mts"])(
    "%s is outside the sources of the apps",
    (file) => expect(placeOf(file)).toBeNull(),
  );
});

describe("refusedBy", () => {
  const door = (folder: string): boolean => folder === "apps/core/src/secrets";
  const kinds = (from: string, target: string): string[] =>
    (["direction", "door"] as const).filter((kind) => refusedBy(kind, placeOf(from)!, target, door) !== null);

  it("a higher layer is refused, the same layer and the lower ones are not", () => {
    expect(kinds("apps/core/src/llm/a.ts", "apps/core/src/turn/etat")).toEqual(["direction"]);
    expect(kinds("apps/core/src/turn/a.ts", "apps/core/src/llm/client")).toEqual([]);
    expect(kinds("apps/core/src/turn/a.ts", "apps/core/src/loop/boucle")).toEqual([]);
    expect(kinds("apps/core/src/journal.ts", "apps/core/src/main")).toEqual(["direction"]);
    expect(kinds("apps/frontend/src/utils/a.ts", "apps/frontend/src/features/chat/a")).toEqual(["direction"]);
  });

  it("the source folder itself is its index", () => {
    expect(kinds("apps/core/src/journal.ts", "apps/core/src")).toEqual(["direction"]);
    expect(kinds("apps/core/src/llm/a.ts", "apps/core/src")).toEqual(["direction"]);
    expect(kinds("apps/core/src/main.ts", "apps/core/src")).toEqual([]);
  });

  it("a member with a door is entered through its index only", () => {
    const from = "apps/core/src/turn/a.ts";
    expect(kinds(from, "apps/core/src/secrets/stockage")).toEqual(["door"]);
    expect(kinds(from, "apps/core/src/secrets/coffre/index")).toEqual(["door"]);
    for (const way of ["", "/index", "/index.ts"])
      expect(kinds(from, `apps/core/src/secrets${way}`)).toEqual([]);
    expect(kinds(from, "apps/core/src/llm/client")).toEqual([]);
    expect(kinds("apps/core/src/base.ts", "apps/core/src/secrets/reprise")).toEqual(["direction", "door"]);
  });

  it("a member imports its own files freely, across the containers too", () => {
    expect(kinds("apps/core/src/secrets/a.ts", "apps/core/src/secrets/stockage")).toEqual([]);
    expect(
      kinds("apps/frontend/src/components/chat/A.vue", "apps/frontend/src/features/chat/page/types"),
    ).toEqual([]);
  });

  it("another app, a path outside the sources and an unlisted member are left to the other rules", () => {
    expect(kinds("apps/core/src/turn/a.ts", "apps/toolhost/src/files/agent")).toEqual([]);
    expect(kinds("apps/core/src/turn/a.ts", "apps/core/test/a")).toEqual([]);
    expect(kinds("apps/core/src/turn/a.ts", "apps/core/src/unlisted/a")).toEqual([]);
  });
});

describe("ARCHITECTURE.md", () => {
  it("its table of names is the one of the map", () => {
    const rows = new Map<string, string[]>();
    for (const [i, app] of APP_NAMES.entries())
      for (const layer of APPS[app]!.layers)
        for (const folder of layer.members.filter((m) => !m.includes("."))) {
          const row = rows.get(folder) ?? APP_NAMES.map(() => "");
          row[i] = layer.name;
          rows.set(folder, row);
        }
    const expected = [...rows]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, row]) => `| \`${name}\` | ${row.join(" | ")} |`);
    const text = readFileSync(path.join(ROOT, "ARCHITECTURE.md"), "utf8");
    const section = text.slice(text.indexOf("### Layers and names")).split(/\n#{2,3} /)[0]!;
    expect(section.split("\n").filter((line) => line.startsWith("| `"))).toEqual(expected);
    for (const app of APP_NAMES)
      expect(section).toContain(`- ${app}: ${APPS[app]!.layers.map((l) => l.name).join(", ")}`);
  });
});
