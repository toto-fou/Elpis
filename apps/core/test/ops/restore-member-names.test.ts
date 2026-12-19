// SPDX-License-Identifier: MIT
/** apps/core/test/ops/restore-member-names.test.ts — where a backup member is written on restore, or why it is refused: `..`, absolute names, links of the target folders, a link member, a NUL, a file on the path. */
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ecrireZip } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { restoreFromZip } from "../../src/ops/restore";
import type { RestoreFolders } from "../../src/ops/restore";
import { journalMuet } from "../aides";

let R = "";
let base: Base;
let restoreConfig: () => void = () => undefined;

const folders = (): RestoreFolders => ({
  dbPath: join(R, "i", "user_db", "app.db"),
  userDbDir: join(R, "i", "user_db"),
  sandboxDir: join(R, "i", "sb"),
  memoryDir: join(R, "i", "memory"),
  globalSkillsDir: join(R, "user_db", "global_skills"),
  skinsDir: join(R, "i", "skins"),
  skillsDir: join(R, "i", "skills"),
});

/** Archive of `members` (name, content, Unix mode of the member). */
function archive(members: readonly (readonly [string, string, number?])[]): string {
  const z = join(R, "restore.zip");
  writeFileSync(
    z,
    ecrireZip(
      members.map(([nom, text, mode]) => ({
        nom,
        donnees: Buffer.from(text),
        dateHeure: [2020, 1, 1, 0, 0, 0] as [number, number, number, number, number, number],
        attributsExternes: (mode ?? 0o100600) * 0x10000,
      })),
    ),
  );
  return z;
}

/** Files and links under `R` but the archive and the database files: `f <path> <content>`, `l <path> -> <target>`. */
function tree(dir = R, rel = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const r = (rel ? `${rel}/${name}` : name).replaceAll(R.slice(1), "<R>");
    if (r === "restore.zip" || r.startsWith("i/user_db/app.db")) continue;
    const st = lstatSync(p);
    if (st.isSymbolicLink()) out.push(`l ${r} -> ${readlinkSync(p).replaceAll(R, "<R>")}`);
    else if (st.isDirectory()) out.push(...tree(p, r));
    else out.push(`f ${r} ${readFileSync(p, "utf8")}`);
  }
  return out;
}

const shown = (lines: readonly string[]): string[] => lines.map((l) => l.replaceAll(R, "<R>"));

beforeEach(async () => {
  R = realpathSync.native(mkdtempSync(join(tmpdir(), "elpis-restore-names-")));
  mkdirSync(join(R, "i", "user_db", "sub"), { recursive: true });
  mkdirSync(join(R, "outside"));
  writeFileSync(join(R, "outside", "target.txt"), "intact");
  writeFileSync(join(R, "i", "user_db", "secret.key"), "s");
  symlinkSync(join(R, "outside"), join(R, "i", "user_db", "to-outside"));
  symlinkSync(join(R, "i", "user_db", "sub"), join(R, "i", "user_db", "to-sub"));
  symlinkSync(join(R, "outside", "target.txt"), join(R, "i", "user_db", "file-link"));
  symlinkSync(join(R, "outside", "absent.txt"), join(R, "i", "user_db", "dead-outside"));
  symlinkSync(join(R, "i", "user_db", "created.txt"), join(R, "i", "user_db", "dead-inside"));
  restoreConfig = surchargerConfig({
    CONFIG_JSON_PATH: join(R, "config.json"),
    DB_PATH: join(R, "i", "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    PROJECT_ROOT: join(R, "i"),
  });
  invalidateConfigCache();
  base = ouvrirBase({ backend: "sqlite", path: join(R, "i", "user_db", "app.db") });
  await initialiserBase(base);
  await base.exec(
    "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (1,'alice','s','h',0,1)",
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await base.fermer();
  restoreConfig();
  invalidateConfigCache();
  rmSync(R, { recursive: true, force: true });
});

describe("restore: member name → written place or refusal", () => {
  it("user_db, images, skins and skills members: `..`, absolute names, links, a file on the path; the former MCP servers left out and counted", async () => {
    const z = archive([
      ["user_db/../evil", "e"],
      ["user_db/a/../b.txt", "b"],
      ["user_db/.", "dot"],
      [`user_db/${R}/outside/abs.txt`, "abs-out"],
      [`user_db/${R}/i/user_db/abs-inside.txt`, "abs-in"],
      ["user_db/to-outside/x.txt", "via-link-out"],
      ["user_db/to-sub/y.txt", "via-link-in"],
      ["user_db/file-link", "over-link"],
      ["user_db/dead-outside", "dead-out"],
      ["user_db/dead-inside", "dead-in"],
      ["user_db/secret.key/x", "under-file"],
      ["user_db/secret.key/y/z", "under-file-deep"],
      ["user_db/new/deep/f.txt", "deep"],
      ["generated_images/../x", "img-up"],
      ["generated_images/1/a.png", "png"],
      ["mcp_custom_servers/../../out", "mcp-up"],
      ["mcp_custom_servers/srv/../../out2", "mcp-up2"],
      ["mcp_custom_servers/srv/server.py", "py"],
      ["user_skins/a/../../x", "skin-up"],
      ["user_skills/k/../SKILL.md", "skill"],
    ]);
    const r = await restoreFromZip(z, "full", folders(), base, journalMuet);
    expect({ restored: shown(r.restored), errors: shown(r.errors), tree: tree() }).toEqual({
      restored: [
        "user_db/a/../b.txt",
        "user_db/<R>/i/user_db/abs-inside.txt",
        "user_db/to-sub/y.txt",
        "user_db/dead-inside",
        "user_db/new/deep/f.txt",
        "generated_images/1/a.png",
        "user_skills/k/../SKILL.md",
      ],
      errors: [
        "user_db/../evil: chemin hors du dossier cible",
        "user_db/.: chemin hors du dossier cible",
        "user_db/<R>/outside/abs.txt: chemin hors du dossier cible",
        "user_db/to-outside/x.txt: chemin hors du dossier cible",
        "user_db/file-link: chemin hors du dossier cible",
        "user_db/dead-outside: chemin hors du dossier cible",
        "user_db/secret.key/x: EEXIST: file already exists, mkdir '<R>/i/user_db/secret.key'",
        "user_db/secret.key/y/z: ENOTDIR: not a directory, mkdir '<R>/i/user_db/secret.key/y'",
        "generated_images/../x: chemin hors du dossier cible",
        "mcp_custom_servers/: 3 fichier(s) non restaurés (les serveurs MCP déposés n'existent plus dans Elpis)",
        "user_skins/a/../../x: chemin hors du dossier cible",
      ],
      tree: [
        "f i/skills/SKILL.md skill",
        "f i/user_db/abs-inside.txt abs-in",
        "f i/user_db/b.txt b",
        "f i/user_db/created.txt dead-in",
        "l i/user_db/dead-inside -> <R>/i/user_db/created.txt",
        "l i/user_db/dead-outside -> <R>/outside/absent.txt",
        "l i/user_db/file-link -> <R>/outside/target.txt",
        "f i/user_db/generated_images/1/a.png png",
        "f i/user_db/new/deep/f.txt deep",
        "f i/user_db/secret.key s",
        "f i/user_db/sub/y.txt via-link-in",
        "l i/user_db/to-outside -> <R>/outside",
        "l i/user_db/to-sub -> <R>/i/user_db/sub",
        "f outside/target.txt intact",
      ],
    });
  });

  it("a NUL ends the member name; a member stored as a link is written as a file holding its target", async () => {
    const z = archive([
      ["user_db/a\0b", "nul"],
      ["user_db/link-member", "/etc/passwd", 0o120777],
      ["sandboxes/alice/link-member", "/etc/passwd", 0o120777],
    ]);
    const r = await restoreFromZip(z, "full", folders(), base, journalMuet);
    expect({ restored: shown(r.restored), errors: shown(r.errors), tree: tree() }).toEqual({
      restored: ["user_db/a", "user_db/link-member", "sandboxes/alice/link-member"],
      errors: [],
      tree: [
        "f i/sb/alice/link-member /etc/passwd",
        "f i/user_db/a nul",
        "l i/user_db/dead-inside -> <R>/i/user_db/created.txt",
        "l i/user_db/dead-outside -> <R>/outside/absent.txt",
        "l i/user_db/file-link -> <R>/outside/target.txt",
        "f i/user_db/link-member /etc/passwd",
        "f i/user_db/secret.key s",
        "l i/user_db/to-outside -> <R>/outside",
        "l i/user_db/to-sub -> <R>/i/user_db/sub",
        "f outside/target.txt intact",
      ],
    });
  });

  it("one account per service: the saved browser states, which the tool host alone keeps, are left out and counted", async () => {
    const members = [
      ["sandboxes/alice/.elpis-browser/state_alice__1.json", "{}"],
      ["sandboxes/bob/.elpis-browser/state_bob__2.json", "{}"],
    ] as const;
    vi.stubEnv("ELPIS_GROUPE_DONNEES", "elpis-data");
    const apart = await restoreFromZip(archive(members), "full", folders(), base, journalMuet);
    expect([apart.restored, apart.errors]).toEqual([
      [],
      [
        "sandboxes/*/.elpis-browser/: 2 état(s) de session du navigateur non restauré(s) (un compte par service)",
      ],
    ]);
    vi.unstubAllEnvs();
    const together = await restoreFromZip(archive(members), "full", folders(), base, journalMuet);
    expect([together.restored, together.errors]).toEqual([members.map(([name]) => name), []]);
  });

  it("memory and sandbox members: `..`, empty parts, an absolute part", async () => {
    const z = archive([
      ["user_db/memoire/../x", "mem-up"],
      ["user_db/memoire/alice/../../y", "mem-up2"],
      ["user_db/memoire/alice/MEMORY.md", "m"],
      ["sandboxes/alice/../../x", "sb-up"],
      ["sandboxes//bob/memory/m.md", "sb-empty"],
      [`sandboxes/${R}/outside/memory/m.md`, "sb-abs"],
      ["sandboxes/alice/notes.txt", "n"],
    ]);
    const r = await restoreFromZip(z, "full", folders(), base, journalMuet);
    expect({ restored: shown(r.restored), errors: shown(r.errors), tree: tree() }).toEqual({
      restored: [
        "user_db/memoire/alice/MEMORY.md",
        "sandboxes//bob/memory/m.md",
        "sandboxes/<R>/outside/memory/m.md",
        "sandboxes/alice/notes.txt",
      ],
      errors: [
        "user_db/memoire/../x: '..' component refused: \"../x\"",
        "user_db/memoire/alice/../../y: '..' component refused: \"alice/../../y\"",
        "sandboxes/alice/../../x: nom non canonique, ignoré",
      ],
      tree: [
        "f i/memory/alice/MEMORY.md m",
        "f i/memory/bob/memory/m.md sb-empty",
        "f i/sb/alice/notes.txt n",
        "f i/sb/<R>/outside/memory/m.md sb-abs",
        "l i/user_db/dead-inside -> <R>/i/user_db/created.txt",
        "l i/user_db/dead-outside -> <R>/outside/absent.txt",
        "l i/user_db/file-link -> <R>/outside/target.txt",
        "f i/user_db/secret.key s",
        "l i/user_db/to-outside -> <R>/outside",
        "l i/user_db/to-sub -> <R>/i/user_db/sub",
        "f outside/target.txt intact",
      ],
    });
  });
});
