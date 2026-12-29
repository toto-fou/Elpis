// SPDX-License-Identifier: MIT
/** apps/core/test/memory/magasin.test.ts — mémoire : verrous du magasin, écritures atomiques, portées, notes et messages d'un tour, migration et journal (port de tests/memory). */
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as dormir } from "node:timers/promises";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isErrno } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import { VerrouFichier } from "@elpis/locks";

import {
  computeEntryId,
  indexTurn,
  installerComptesMemoire,
  installerIndexSessions,
  LEGACY_MEMORY_SUBDIR,
  MarkdownStore,
  MEMORY_SUBDIR,
  memoryJournal,
  migrateLegacyMemory,
  safeUsername,
  scopeHash,
  storeFor,
  StoreBusyError,
  storeTransaction,
  turnMemoryBlock,
} from "../../src/memory";
import type { MessageIndexe } from "../../src/memory";

const dossiers: string[] = [];

async function tmp(): Promise<string> {
  const d = await mkdtemp(path.join(os.tmpdir(), "elpis-memoire-"));
  dossiers.push(d);
  return d;
}

afterAll(async () => {
  await Promise.all(dossiers.map((d) => rm(d, { recursive: true, force: true })));
});

const existe = (p: string): Promise<boolean> =>
  stat(p).then(
    () => true,
    (e: unknown) => {
      if (!isErrno(e, "ENOENT")) throw e;
      return false;
    },
  );

describe("magasin : limite de caractères", () => {
  it("counts the serialized store in UTF-16 units, like the memory routes and the settings page", async () => {
    const s = new MarkdownStore(path.join(await tmp(), "MEMORY.md"), 10, { label: "MEMORY.md" });
    expect((await s.add("😀😀😀")).ok).toBe(true);
    expect(await s.charCount()).toBe(6);
    const refus = await s.add("😀😀");
    expect(refus.ok).toBe(false);
    expect(refus.error_code).toBe("over_limit");
  });
});

describe("magasin : verrous bornés", () => {
  it("un verrou tenu par un autre détenteur lève StoreBusyError, puis l'écriture repasse", async () => {
    const s = new MarkdownStore(path.join(await tmp(), "MEMORY.md"), 200, {
      label: "MEMORY.md",
      lockTimeoutS: 0.3,
    });
    expect((await s.add("fact")).ok).toBe(true);
    const verrou = `${s.path}.lock`;
    expect(await existe(verrou)).toBe(false);
    const autre = new VerrouFichier(verrou);
    await autre.acquerir();
    try {
      await expect(s.add("autre fait")).rejects.toThrow(
        new StoreBusyError("lock MEMORY.md.lock not acquired after 0.3s"),
      );
    } finally {
      await autre.rendre();
    }
    expect((await s.add("autre fait")).ok).toBe(true);
  });

  it("le verrou d'un processus disparu est repris", async () => {
    const s = new MarkdownStore(path.join(await tmp(), "MEMORY.md"), 200, {
      label: "MEMORY.md",
      lockTimeoutS: 0.3,
    });
    const verrou = `${s.path}.lock`;
    await writeFile(
      verrou,
      JSON.stringify({ v: 1, pid: 2 ** 22 + 7, hote: os.hostname(), debut: 0, proc: "appmcp" }) + "\n",
    );
    expect((await s.add("fact")).ok).toBe(true);
    expect(await existe(verrou)).toBe(false);
  });

  it("le verrou du processus est borné lui aussi (message de Python)", async () => {
    const chemin = path.join(await tmp(), "MEMORY.md");
    const long = storeTransaction(chemin, 5, () => dormir(400));
    await expect(storeTransaction(chemin, 0.2, async () => undefined)).rejects.toThrow(
      new StoreBusyError("internal lock of MEMORY.md not acquired after 0.2s"),
    );
    await long;
  });

  it("des ajouts concurrents ne perdent aucune entrée", async () => {
    const s = new MarkdownStore(path.join(await tmp(), "MEMORY.md"), 100_000);
    const r = await Promise.all(Array.from({ length: 25 }, (_v, i) => s.add(`fait ${i}`)));
    expect(r.every((x) => x.ok)).toBe(true);
    expect((await s.entries()).toSorted()).toEqual(
      Array.from({ length: 25 }, (_v, i) => `fait ${i}`).toSorted(),
    );
  });

  it("écrit par un temporaire 0600 remplacé, sans résidu", async () => {
    const d = await tmp();
    const s = new MarkdownStore(path.join(d, "sous", "MEMORY.md"), 1000);
    await s.add("un");
    await s.replace("un", "deux");
    expect((await stat(s.path)).mode & 0o777).toBe(0o600);
    expect(await readdir(path.join(d, "sous"))).toEqual(["MEMORY.md"]);
    expect(await readFile(s.path, "utf8")).toBe("deux");
  });

  it("one account per service: readable by the data group (the console's backup), written by the owner alone", async () => {
    vi.stubEnv("ELPIS_GROUPE_DONNEES", String(process.getgid?.() ?? 0));
    try {
      const s = new MarkdownStore(path.join(await tmp(), "MEMORY.md"), 1000);
      await s.add("un");
      expect((await stat(s.path)).mode & 0o777).toBe(0o640);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("usage percentage: a number rounded to one decimal, 0 without a limit", async () => {
    const file = path.join(await tmp(), "MEMORY.md");
    expect((await new MarkdownStore(file, 10).add("12345")).usage_pct).toBe(50);
    expect((await new MarkdownStore(file, 3).remove("absent")).usage_pct).toBe(166.7);
    expect((await new MarkdownStore(file, 0).add("x")).usage_pct).toBe(0);
  });

  it("l'id rendu préfixe la première ligne de l'entrée seulement", async () => {
    const d = await tmp();
    await new MarkdownStore(path.join(d, "MEMORY.md"), 200).add("ligne un\nligne deux");
    const bloc = await new MarkdownStore(path.join(d, "MEMORY.md"), 200).renderBlock();
    const id = computeEntryId("ligne un\nligne deux");
    expect(bloc).toContain(`[${id}] ligne un\nligne deux`);
    expect(bloc).not.toContain(`[${id}] ligne deux`);
  });
});

describe("portées", () => {
  it("racine pour le chat, scopes/<hash> pour l'agentique, USER.md commun", async () => {
    const d = await tmp();
    expect(storeFor("memory", "alice", "user", d).path).toBe(
      path.join(d, "alice", MEMORY_SUBDIR, "MEMORY.md"),
    );
    expect(storeFor("memory", "alice", "", d).path).toBe(path.join(d, "alice", MEMORY_SUBDIR, "MEMORY.md"));
    expect(storeFor("memory", "bob", "pipeline:42:node:7", d).path).toBe(
      path.join(d, "bob", MEMORY_SUBDIR, "scopes", scopeHash("pipeline:42:node:7"), "MEMORY.md"),
    );
    expect(storeFor("user", "carol", "team:5", d).path).toBe(storeFor("user", "carol", "user", d).path);
    expect(safeUsername("../../etc")).toBe("etc");
    expect(safeUsername(null)).toBe("guest");
  });

  it("limites et libellés par genre", async () => {
    const d = await tmp();
    const m = storeFor("memory", "eve", "user", d, { memoryLimit: 2200, userLimit: 1375 });
    const u = storeFor("user", "eve", "user", d, { memoryLimit: 2200, userLimit: 1375 });
    expect([m.charLimit, m.label, u.charLimit, u.label]).toEqual([2200, "MEMORY.md", 1375, "USER.md"]);
  });
});

describe("notes of a turn", () => {
  let dir = "";
  let restore: () => void;
  beforeEach(async () => {
    dir = await tmp();
    restore = overrideConfig({ MEMORY_DIR: dir, MEMORY_MD_CHAR_LIMIT: 300, USER_MD_CHAR_LIMIT: 250 });
  });
  afterEach(() => restore());

  it("one block, read when the turn starts, with the limits of the configuration", async () => {
    await storeFor("memory", "frank", "user", dir).add("initial fact");
    const block = await turnMemoryBlock("frank", "user");
    expect(block.startsWith("# Memory (snapshot)\n\n")).toBe(true);
    expect(block).toContain("\n\n## MEMORY.md  (12/300 chars · 4.0%)");
    expect(block).toContain("initial fact");
    await storeFor("memory", "frank", "user", dir).add("added mid-session");
    expect(block).not.toContain("added mid-session");
    expect(await turnMemoryBlock("frank", "user")).toContain("added mid-session");
  });

  it("USER.md before MEMORY.md; nothing when both are empty", async () => {
    expect(await turnMemoryBlock("gus", "user")).toBe("");
    await storeFor("memory", "gus", "user", dir).add("note");
    await storeFor("user", "gus", "user", dir).add("profil");
    const block = await turnMemoryBlock("gus", "user");
    expect(block.indexOf("## USER.md")).toBeLessThan(block.indexOf("## MEMORY.md"));
    expect(block).toContain("## USER.md  (6/250 chars · 2.4%)\n");
  });

  it("notes that do not read are read once more, then left out: the turn goes on", async () => {
    await storeFor("memory", "hal", "user", dir).add("note");
    const render = vi.spyOn(MarkdownStore.prototype, "renderBlock");
    render.mockRejectedValueOnce(new Error("panne"));
    expect(await turnMemoryBlock("hal", "user")).toContain("note");
    render.mockRejectedValueOnce(new Error("panne")).mockRejectedValueOnce(new Error("panne"));
    expect(await turnMemoryBlock("hal", "user")).toBe("");
  });
});

describe("messages of a finished turn", () => {
  afterEach(() => {
    installerComptesMemoire(null);
    installerIndexSessions(null);
  });

  it("indexes the two messages (scope of the chat = ''), the account read once", async () => {
    const indexes: MessageIndexe[] = [];
    let reads = 0;
    installerComptesMemoire({
      idUtilisateur: async (u) => {
        reads++;
        return u === "jo" ? 7 : null;
      },
    });
    installerIndexSessions({
      indexerMessage: async (m) => {
        indexes.push(m);
      },
    });
    await indexTurn("jo", "user", "c1", "  question  ", "réponse");
    await indexTurn("jo", "user", "c1", "", "   ");
    expect(reads).toBe(1);
    expect(indexes.map(({ ts: _ts, ...m }) => m)).toEqual([
      { user_id: 7, app: "chat", session_id: "c1", scope_key: "", role: "user", content: "question" },
      { user_id: 7, app: "chat", session_id: "c1", scope_key: "", role: "assistant", content: "réponse" },
    ]);
    await indexTurn("jo", "project:1", "c2", "x", "");
    expect(indexes.at(-1)).toMatchObject({ scope_key: "project:1", session_id: "c2" });
    await indexTurn("inconnu", "user", "c3", "x", "y");
    expect(indexes).toHaveLength(3);
  });

  it("a message that does not index leaves the other one; without accounts nor index, the turn goes on", async () => {
    await indexTurn("kim", "user", "c1", "a", "b");
    const seen: string[] = [];
    installerComptesMemoire({ idUtilisateur: () => Promise.resolve(7) });
    installerIndexSessions({
      indexerMessage: (m) => {
        seen.push(m.role);
        return Promise.reject(new Error("panne"));
      },
    });
    await indexTurn("kim", "user", "c1", "a", "b");
    expect(seen).toEqual(["user", "assistant"]);
  });
});

describe("migration de l'ancien .memory", () => {
  it("crée memory quand il n'y a rien à migrer", async () => {
    const d = await tmp();
    const neuf = await migrateLegacyMemory(d, "alice");
    expect(neuf).toBe(path.join(d, "alice", MEMORY_SUBDIR));
    expect((await stat(neuf)).isDirectory()).toBe(true);
    expect(await existe(path.join(d, "alice", LEGACY_MEMORY_SUBDIR))).toBe(false);
  });

  it("copie l'ancien contenu une fois, sous-dossiers compris", async () => {
    const d = await tmp();
    const ancien = path.join(d, "bob", LEGACY_MEMORY_SUBDIR);
    await mkdir(path.join(ancien, "scopes", "deadbeef0000"), { recursive: true });
    await writeFile(path.join(ancien, "USER.md"), "profil bob");
    await writeFile(path.join(ancien, "MEMORY.md"), "note bob");
    await writeFile(path.join(ancien, "scopes", "deadbeef0000", "MEMORY.md"), "scoped");
    const neuf = await migrateLegacyMemory(d, "bob");
    expect(await readFile(path.join(neuf, "USER.md"), "utf8")).toBe("profil bob");
    expect(await readFile(path.join(neuf, "MEMORY.md"), "utf8")).toBe("note bob");
    expect(await readFile(path.join(neuf, "scopes", "deadbeef0000", "MEMORY.md"), "utf8")).toBe("scoped");
  });

  it("n'écrase jamais un memory existant", async () => {
    const d = await tmp();
    const neuf = path.join(d, "carol", MEMORY_SUBDIR);
    await mkdir(neuf, { recursive: true });
    await writeFile(path.join(neuf, "USER.md"), "courant");
    await mkdir(path.join(d, "carol", LEGACY_MEMORY_SUBDIR));
    await writeFile(path.join(d, "carol", LEGACY_MEMORY_SUBDIR, "USER.md"), "ancien");
    expect(await migrateLegacyMemory(d, "carol")).toBe(neuf);
    expect(await readFile(path.join(neuf, "USER.md"), "utf8")).toBe("courant");
  });

  it("magasin manquant : repris de <bacs>/<compte>/memory, sinon de .memory, sans suivre de lien ni toucher la source ; présent, même vide, jamais regarni", async () => {
    const d = await tmp();
    const memoire = path.join(d, "memoire");
    const bacs = path.join(d, "sb");
    const dehors = path.join(d, "dehors");
    await mkdir(dehors);
    await writeFile(path.join(dehors, "secret"), "hors du magasin");
    await mkdir(path.join(bacs, "alice", MEMORY_SUBDIR, "scopes", "abc"), { recursive: true });
    await writeFile(path.join(bacs, "alice", MEMORY_SUBDIR, "USER.md"), "profil alice");
    await writeFile(path.join(bacs, "alice", MEMORY_SUBDIR, "scopes", "abc", "MEMORY.md"), "portée");
    await symlink(path.join(dehors, "secret"), path.join(bacs, "alice", MEMORY_SUBDIR, "lien"));
    await symlink(dehors, path.join(bacs, "alice", MEMORY_SUBDIR, "dossier-lien"));
    await mkdir(path.join(bacs, "bob", LEGACY_MEMORY_SUBDIR), { recursive: true });
    await writeFile(path.join(bacs, "bob", LEGACY_MEMORY_SUBDIR, "MEMORY.md"), "note bob");
    await symlink(path.join(bacs, "alice"), path.join(bacs, "carol"));
    await mkdir(path.join(bacs, "_snapshots", MEMORY_SUBDIR), { recursive: true });
    await writeFile(path.join(bacs, "_snapshots", MEMORY_SUBDIR, "1.tar.zst"), "instantané");
    await mkdir(path.join(memoire, "dan", MEMORY_SUBDIR), { recursive: true });
    await mkdir(path.join(bacs, "dan", MEMORY_SUBDIR), { recursive: true });
    await writeFile(path.join(bacs, "dan", MEMORY_SUBDIR, "USER.md"), "ancien profil de dan");
    const neuf = await migrateLegacyMemory(memoire, "alice", bacs);
    expect((await readdir(neuf)).sort()).toEqual(["USER.md", "scopes"]);
    expect(await readFile(path.join(neuf, "scopes", "abc", "MEMORY.md"), "utf8")).toBe("portée");
    expect(await readFile(path.join(bacs, "alice", MEMORY_SUBDIR, "USER.md"), "utf8")).toBe("profil alice");
    for (const f of ["USER.md", "scopes/abc/MEMORY.md"]) await rm(path.join(neuf, f));
    await migrateLegacyMemory(memoire, "alice", bacs);
    expect(await existe(path.join(neuf, "USER.md"))).toBe(false);
    expect(
      await readFile(path.join(await migrateLegacyMemory(memoire, "bob", bacs), "MEMORY.md"), "utf8"),
    ).toBe("note bob");
    expect(await readdir(await migrateLegacyMemory(memoire, "carol", bacs))).toEqual([]);
    expect(await readdir(await migrateLegacyMemory(memoire, "_snapshots", bacs))).toEqual([]);
    expect(await readdir(await migrateLegacyMemory(memoire, "dan", bacs))).toEqual([]);
    expect((await readdir(path.join(memoire, "alice"))).sort()).toEqual([MEMORY_SUBDIR]);
    await unlink(path.join(bacs, "carol"));
  });

  it("ancien magasin : dates gardées, fichier au-delà du plafond laissé", async () => {
    const d = await tmp();
    const ancien = path.join(d, "sb", "alice", MEMORY_SUBDIR);
    await mkdir(ancien, { recursive: true });
    await writeFile(path.join(ancien, "USER.md"), "profil");
    await utimes(path.join(ancien, "USER.md"), 1_700_000_000, 1_700_000_000);
    await writeFile(path.join(ancien, "gros.bin"), "");
    await truncate(path.join(ancien, "gros.bin"), 17 * 1024 * 1024);
    const neuf = await migrateLegacyMemory(path.join(d, "memoire"), "alice", path.join(d, "sb"));
    expect(await readdir(neuf)).toEqual(["USER.md"]);
    expect((await stat(path.join(neuf, "USER.md"))).mtimeMs).toBe(1_700_000_000_000);
  });

  it("ancien magasin des sandboxes d'un autre compte (un compte par service) : laissé, jamais repris", async () => {
    const d = await tmp();
    const memoire = path.join(d, "memoire");
    const bacs = path.join(d, "sb");
    await mkdir(path.join(bacs, "alice", MEMORY_SUBDIR), { recursive: true });
    await writeFile(path.join(bacs, "alice", MEMORY_SUBDIR, "USER.md"), "écrit par un autre compte");
    vi.spyOn(process, "geteuid").mockReturnValue((process.geteuid?.() ?? 0) + 1);
    try {
      expect(await readdir(await migrateLegacyMemory(memoire, "alice", bacs))).toEqual([]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("nom de compte assaini ; une copie en échec crée quand même le dossier, sans lever", async () => {
    const d = await tmp();
    expect(await migrateLegacyMemory(d, "Jean.Dupont")).toBe(path.join(d, "JeanDupont", MEMORY_SUBDIR));
    const ancien = path.join(d, "dan", LEGACY_MEMORY_SUBDIR);
    await mkdir(ancien, { recursive: true });
    await writeFile(path.join(ancien, "USER.md"), "secret");
    await chmod(path.join(ancien, "USER.md"), 0o000);
    try {
      const neuf = await migrateLegacyMemory(d, "dan");
      expect((await stat(neuf)).isDirectory()).toBe(true);
    } finally {
      await chmod(path.join(ancien, "USER.md"), 0o600);
    }
  });
});

describe("journal", () => {
  it("borné : au-delà de 250 lignes, les 200 dernières sont gardées", async () => {
    const d = await tmp();
    for (let i = 0; i < 255; i++)
      await memoryJournal.append(d, { action: "add", store: "memory", before: [], after: [`n${i}`] });
    const recs = await memoryJournal.records(d);
    expect(recs.length).toBeLessThanOrEqual(250);
    expect(recs.at(-1)?.["after"]).toEqual(["n254"]);
  });

  it("une écriture sans effet n'est pas journalisée (ni fichier ni dossier)", async () => {
    const d = path.join(await tmp(), "absent");
    expect(
      await memoryJournal.append(d, { action: "add", store: "memory", before: ["a"], after: ["a"] }),
    ).toBeNull();
    expect(await memoryJournal.records(d)).toEqual([]);
    expect(await existe(d)).toBe(false);
  });

  it("des écritures concurrentes donnent chacune une ligne entière", async () => {
    const d = await tmp();
    const ops = await Promise.all(
      Array.from({ length: 30 }, (_v, i) =>
        memoryJournal.append(d, {
          action: "add",
          store: "user",
          before: [],
          after: [`é ${i}`],
          chat_id: `c${i}`,
        }),
      ),
    );
    const recs = await memoryJournal.records(d);
    expect(recs.map((r) => r["op"]).toSorted()).toEqual(ops.toSorted());
    expect(await existe(`${memoryJournal.journalPath(d)}.lock`)).toBe(false);
    const r = await memoryJournal.get(d, ` ${String(ops[3]).toUpperCase()} `);
    expect(r?.["chat_id"]).toBe("c3");
  });
});
