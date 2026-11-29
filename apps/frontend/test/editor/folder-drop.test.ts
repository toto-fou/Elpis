// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/folder-drop.test.ts — import into the sandbox (import-sandbox.ts): a dropped folder keeps its tree, a dropped file its bare name, the target folder prefixes paths; checked on the paths of the space pre-check sent to the server. */
import { describe, expect, it, vi } from "vitest";

import type { GestionnaireSession } from "../../src/features/auth/session";
import type { Importeur } from "../../src/features/editor/importeur";
import { importeur } from "../../src/features/editor/importeur";
import { creerImportSandbox } from "../../src/features/editor/import-sandbox";
import { json } from "../aides";

type FsNode = { type: "file"; name: string } | { type: "dir"; name: string; children: FsNode[] };

/** Fake FileSystemEntry: folder reader returning one element per batch, then empty. */
function entry(n: FsNode): FileSystemEntry {
  if (n.type === "file") {
    return {
      isFile: true,
      isDirectory: false,
      name: n.name,
      file: (ok: (f: File) => void) => ok(new File(["x"], n.name)),
    } as unknown as FileSystemEntry;
  }
  return {
    isFile: false,
    isDirectory: true,
    name: n.name,
    createReader: () => {
      const rest = [...n.children];
      return {
        readEntries: (ok: (e: FileSystemEntry[]) => void) => {
          ok(rest.splice(0, 1).map(entry));
        },
      };
    },
  } as unknown as FileSystemEntry;
}

/** Imports and returns the paths announced to the pre-check (refused, so nothing is sent afterwards). */
async function announcedPaths(run: (imp: Importeur) => Promise<unknown>): Promise<string[]> {
  const bodies: string[] = [];
  const fetchAuth = vi.fn(async (_url: string, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return json({ fits: false, reason: "remaining", allowed_bytes: 0, needed_bytes: 1 });
  });
  creerImportSandbox({
    session: {} as unknown as GestionnaireSession,
    fetchAuth,
    showToast: () => undefined,
    handleSessionExpired: () => undefined,
    editeur: () => null,
  });
  const imp = importeur();
  if (!imp) throw new Error("importer not wired");
  await run(imp);
  const sent = JSON.parse(bodies[0] ?? "{}") as { files: { path: string }[] };
  return sent.files.map((f) => f.path);
}

const tree: FsNode = {
  type: "dir",
  name: "project",
  children: [
    {
      type: "dir",
      name: "a",
      children: [
        { type: "file", name: "x.js" },
        { type: "file", name: "y.js" },
      ],
    },
    { type: "dir", name: "b", children: [{ type: "file", name: "z.css" }] },
    { type: "file", name: "readme.md" },
  ],
};

describe("folder drop into the sandbox", () => {
  it("a dropped folder keeps its tree", async () => {
    const paths = await announcedPaths((imp) => imp.entrees([entry(tree)], ""));
    expect(paths.sort()).toEqual([
      "project/a/x.js",
      "project/a/y.js",
      "project/b/z.css",
      "project/readme.md",
    ]);
  });

  it("a file dropped at the root keeps its bare name", async () => {
    const paths = await announcedPaths((imp) =>
      imp.entrees([entry({ type: "file", name: "racine.txt" })], ""),
    );
    expect(paths).toEqual(["racine.txt"]);
  });

  it("a deep tree is walked entirely", async () => {
    const deep: FsNode = {
      type: "dir",
      name: "l1",
      children: [
        {
          type: "dir",
          name: "l2",
          children: [{ type: "dir", name: "l3", children: [{ type: "file", name: "deep.txt" }] }],
        },
      ],
    };
    expect(await announcedPaths((imp) => imp.entrees([entry(deep)], ""))).toEqual(["l1/l2/l3/deep.txt"]);
  });

  it("a button file: bare name, or relative path of a chosen folder", async () => {
    const flat = new File(["x"], "doc.pdf");
    expect(await announcedPaths((imp) => imp.fichiers([flat], ""))).toEqual(["doc.pdf"]);
    const inFolder = new File(["x"], "b.txt");
    Object.defineProperty(inFolder, "webkitRelativePath", { value: "top/a/b.txt" });
    expect(await announcedPaths((imp) => imp.fichiers([inFolder], ""))).toEqual(["top/a/b.txt"]);
  });

  it("the target folder prefixes both input forms", async () => {
    const inFolder = new File(["x"], "b.txt");
    Object.defineProperty(inFolder, "webkitRelativePath", { value: "top/b.txt" });
    expect(await announcedPaths((imp) => imp.fichiers([inFolder], "dest"))).toEqual(["dest/top/b.txt"]);
    const folder: FsNode = { type: "dir", name: "top", children: [{ type: "file", name: "b.txt" }] };
    expect(await announcedPaths((imp) => imp.entrees([entry(folder)], "dest"))).toEqual(["dest/top/b.txt"]);
  });
});
