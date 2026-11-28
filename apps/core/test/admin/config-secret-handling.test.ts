// SPDX-License-Identifier: MIT
/** apps/core/test/admin/config-secret-handling.test.ts — secrets of config.json through the configuration routes: conflict replies, lists, sections, a file that does not parse. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  CHEMINS_GERES_INSTALLATION,
  dig,
  MASQUE_SECRET,
  plant,
  SECRETS_MASQUES,
  touchesOwned,
} from "../../src/admin/config";
import { creerFamilleAdminConfig } from "../../src/admin/routes-config";
import { diffConfig } from "../../src/audit-log/diff-config";
import { appTest, journalMuet } from "../aides";

/** Every marker starts with this text: a body that contains it carries a secret. */
const MARK = "marker-";

/** Every secret path holds a distinct marker; a client token maps to a marker too. */
function fileWithSecrets(): Dict {
  const cfg: Dict = { rag: { embed: { model: "m1" } }, metrics: { scrape_token: "shown" } };
  SECRETS_MASQUES.forEach((c, i) => plant(cfg, [...c], `${MARK}${i}`));
  plant(cfg, ["mcp", "local_client_tokens"], { [`${MARK}client`]: `${MARK}mapping` });
  return cfg;
}

/** A desktop machine whose token is a marker numbered `n`. */
const machine = (name: string, n: number): Dict => ({
  name,
  os: "win",
  agent_url: `http://10.0.0.${n}:8765`,
  agent_token: `${MARK}agent-${n}`,
  default: false,
  access: "all",
  allowed_users: [],
});

const withMachines = (...targets: Dict[]): Dict => ({ ...fileWithSecrets(), desktop: { targets } });

const targetsOf = (cfg: Dict): Dict[] => (cfg["desktop"] as { targets: Dict[] }).targets;

const tokensOf = (cfg: Dict): unknown[] =>
  ((cfg["desktop"] as { targets: Dict[] }).targets ?? []).map((t) => [t["name"], t["agent_token"]]);

describe("secrets of config.json through the configuration routes", () => {
  let app: FastifyInstance;
  let folder: string;
  let file: string;
  let restore: () => void;

  const write = (cfg: Dict | string): void => {
    writeFileSync(file, typeof cfg === "string" ? cfg : JSON.stringify(cfg));
    invalidateConfigCache();
  };
  const disk = (): string => readFileSync(file, "utf8");
  const view = async (): Promise<{ body: string; cfg: Dict }> => {
    const r = await app.inject({ method: "GET", url: "/api/admin/config-file?type=main" });
    expect(r.statusCode).toBe(200);
    return { body: r.body, cfg: JSON.parse((r.json() as { content: string }).content) as Dict };
  };
  const saveFile = (cfg: Dict | string) =>
    app.inject({
      method: "POST",
      url: "/api/admin/config-file",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ type: "main", content: typeof cfg === "string" ? cfg : JSON.stringify(cfg) }),
    });
  const stored = (): Dict => JSON.parse(disk()) as Dict;
  const patch = (changes: Dict[], force?: boolean) =>
    app.inject({
      method: "PATCH",
      url: "/api/admin/config",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify(force ? { changes, force } : { changes }),
    });

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "elpis-config-secrets-"));
    file = join(folder, "config.json");
    restore = surchargerConfig({ CONFIG_JSON_PATH: file });
    app = await appTest({
      mode: "admin",
      familles: [creerFamilleAdminConfig({ journal: journalMuet, fermerClientCompression: async () => {} })],
      gardes: {
        admin: (req) => {
          req.utilisateur = { id: 1, username: "root" };
        },
        staff: () => undefined,
      },
    });
  });

  afterAll(async () => {
    await app.close();
    restore();
    invalidateConfigCache();
    rmSync(folder, { recursive: true, force: true });
  });

  describe("conflict replies", () => {
    it("a conflict reply masks secrets, at a secret's path and at each of its parents", async () => {
      const paths = new Set<string>();
      for (const c of SECRETS_MASQUES) for (let n = 1; n <= c.length; n++) paths.add(c.slice(0, n).join("."));
      for (const path of paths) {
        for (const guard of [{ from: "stale" }, { from_absent: true }]) {
          write(fileWithSecrets());
          const before = disk();
          const r = await patch([{ path, ...guard, to: "x" }]);
          expect(r.body, `${path} ${JSON.stringify(guard)}`).not.toContain(MARK);
          if (r.statusCode !== 200) expect(disk(), path).toBe(before);
        }
      }
    });

    it("a change below a secret is answered without the value stored there", async () => {
      write(fileWithSecrets());
      const r = await patch([{ path: `mcp.local_client_tokens.${MARK}client`, from: "stale", to: "x" }]);
      expect([r.statusCode, r.body.includes(`${MARK}mapping`)]).toEqual([409, false]);
    });
  });

  describe("secrets inside lists", () => {
    it("the file page masks a secret-named key inside a list, at any depth, and shows an empty one", async () => {
      write({
        ...withMachines(machine("win-01", 1), { ...machine("win-02", 2), agent_token: "" }),
        extra: {
          grid: [[{ password: `${MARK}deep` }]],
          hosts: [{ name: "h", auth: { api_token: `${MARK}nested` } }],
        },
      });
      const { body, cfg } = await view();
      expect(body).not.toContain(MARK);
      expect(tokensOf(cfg)).toEqual([
        ["win-01", MASQUE_SECRET],
        ["win-02", ""],
      ]);
      expect(cfg["extra"]).toEqual({
        grid: [[{ password: MASQUE_SECRET }]],
        hosts: [{ name: "h", auth: { api_token: MASQUE_SECRET } }],
      });
      expect(cfg["metrics"]).toEqual({ scrape_token: "shown" });
    });

    it("the page of a file that does not parse masks a secret-named key by its name, the scrape token left readable", async () => {
      write(
        `{"desktop": {"targets": [{"name": "w", "agent_token": "${MARK}t", "os": "win"}]}, "metrics": {"scrape_token": "shown"}, "x": `,
      );
      const r = await app.inject({ method: "GET", url: "/api/admin/config-file?type=main" });
      expect((r.json() as { content: string }).content).toBe(
        '{"desktop": {"targets": [{"name": "w", "agent_token": "********", "os": "win"}]}, "metrics": {"scrape_token": "shown"}, "x": ',
      );
    });

    it("a save of the file page keeps each machine's token by its name, whatever the list became", async () => {
      write(withMachines(machine("win-01", 1), machine("win-02", 2), machine("win-03", 3)));
      const { cfg } = await view();
      const [one, two] = targetsOf(cfg);
      (cfg["desktop"] as Dict)["targets"] = [
        two,
        { ...machine("win-04", 4), agent_token: "typed" },
        { ...one, agent_url: "http://10.0.0.9:8765" },
      ];
      expect((await saveFile(cfg)).statusCode).toBe(200);
      expect(tokensOf(stored())).toEqual([
        ["win-02", `${MARK}agent-2`],
        ["win-04", "typed"],
        ["win-01", `${MARK}agent-1`],
      ]);
      expect(disk()).not.toContain(MASQUE_SECRET);
    });

    it("a masked token of a renamed machine, or of a machine with no stored token, is refused and nothing is written", async () => {
      write(withMachines(machine("win-01", 1), { ...machine("win-02", 2), agent_token: "" }));
      const before = disk();
      for (const [edit, detail] of [
        [
          (t: Dict[]) => [{ ...t[0], name: "win-01b" }, t[1]],
          "Le jeton de la machine « win-01 » doit être saisi de nouveau : son nom a changé.",
        ],
        [
          (t: Dict[]) => [t[0], { ...t[1], agent_token: MASQUE_SECRET }],
          "Le jeton de la machine « win-02 » doit être saisi de nouveau.",
        ],
        [
          (t: Dict[]) => [...t, { ...machine("win-05", 5), agent_token: MASQUE_SECRET }],
          "Le jeton de la machine « win-05 » doit être saisi de nouveau.",
        ],
      ] as const) {
        const { cfg } = await view();
        (cfg["desktop"] as Dict)["targets"] = edit(targetsOf(cfg));
        const r = await saveFile(cfg);
        expect([r.statusCode, (r.json() as { detail: string }).detail]).toEqual([400, detail]);
        expect(disk()).toBe(before);
      }
    });

    it("machines without a unique name keep their token only when the list and the machine are unchanged", async () => {
      const unnamed = { ...machine("", 7) };
      write(withMachines(machine("dup", 1), machine("dup", 2), unnamed));
      const { cfg } = await view();
      expect((await saveFile(cfg)).statusCode).toBe(200);
      expect(tokensOf(stored())).toEqual([
        ["dup", `${MARK}agent-1`],
        ["dup", `${MARK}agent-2`],
        ["", `${MARK}agent-7`],
      ]);
      const before = disk();
      const [a, b, c] = targetsOf(cfg);
      for (const targets of [
        [b, a, c],
        [a, { ...b, agent_url: "http://10.0.0.8:8765" }, c],
        [a, b, { ...c, os: "linux" }],
        [a, b],
      ]) {
        (cfg["desktop"] as Dict)["targets"] = targets;
        expect((await saveFile(cfg)).statusCode).toBe(400);
        expect(disk()).toBe(before);
      }
    });

    it("a field-by-field change of the machine list keeps each token, its starting value read on the masked view", async () => {
      write(withMachines(machine("win-01", 1), machine("win-02", 2)));
      const shown = targetsOf((await view()).cfg);
      const moved = [{ ...shown[1], agent_url: "http://10.0.0.9:8765" }, shown[0]];
      const r = await patch([{ path: "desktop.targets", from: shown, to: moved }]);
      expect([r.statusCode, r.body]).toEqual([200, '{"ok":true,"applied":1}']);
      expect(tokensOf(stored())).toEqual([
        ["win-02", `${MARK}agent-2`],
        ["win-01", `${MARK}agent-1`],
      ]);
      const elsewhere = stored();
      targetsOf(elsewhere)[1] = { ...targetsOf(elsewhere)[1], agent_token: `${MARK}changed` };
      write(elsewhere);
      const again = await patch([{ path: "desktop.targets", from: moved, to: [moved[1], moved[0]] }]);
      expect(again.statusCode, again.body).toBe(200);
      expect(tokensOf(stored())).toEqual([
        ["win-01", `${MARK}changed`],
        ["win-02", `${MARK}agent-2`],
      ]);
    });

    it("a field-by-field change that leaves a masked token without its machine is refused", async () => {
      write(withMachines(machine("win-01", 1)));
      const before = disk();
      const shown = targetsOf((await view()).cfg);
      const r = await patch([{ path: "desktop.targets", to: [{ ...shown[0], name: "other" }] }]);
      expect([r.statusCode, r.body]).toEqual([
        400,
        '{"detail":"Le jeton de la machine « win-01 » doit être saisi de nouveau : son nom a changé.","paths":["desktop.targets.0.agent_token"]}',
      ]);
      expect(disk()).toBe(before);
    });

    it("a conflict on the machine list answers with every token masked", async () => {
      write(withMachines(machine("win-01", 1), machine("win-02", 2)));
      const r = await patch([{ path: "desktop.targets", from: "stale", to: [] }]);
      expect(r.statusCode).toBe(409);
      expect(r.body).not.toContain(MARK);
      expect(r.body).toContain(`"agent_token":"${MASQUE_SECRET}"`);
    });
  });

  describe("whole sections", () => {
    it("a change above a masked secret or an installation-managed key is refused, forced or not, and nothing is written", async () => {
      const sections = new Set<string>();
      for (const c of [...SECRETS_MASQUES, ...CHEMINS_GERES_INSTALLATION])
        for (let n = 1; n < c.length; n++) sections.add(c.slice(0, n).join("."));
      expect(sections.size).toBeGreaterThan(5);
      write(fileWithSecrets());
      const before = disk();
      for (const path of sections) {
        const ownedElsewhere = touchesOwned(path.split("."));
        for (const change of [{ to: { max_upload_mb: 60 } }, { to: null }, { delete: true }])
          for (const force of [false, true]) {
            const r = await patch([{ path, ...change }], force);
            expect(r.statusCode, path).toBe(400);
            if (!ownedElsewhere)
              expect(r.body, path).toBe(
                `{"detail":"Section entière refusée : ${path}. Modifiez les réglages un par un.","paths":["${path}"]}`,
              );
          }
      }
      expect(disk()).toBe(before);
    });

    it("a leaf next to a secret, a section without one and a section of lists are still written", async () => {
      write(withMachines(machine("win-01", 1)));
      const r = await patch(
        [
          { path: "app.max_upload_mb", to: 60 },
          { path: "rag.embed.model", to: "m2" },
          { path: "llm", to: { max_requests_per_user: 3 } },
          { path: "desktop.targets", to: [] },
        ],
        true,
      );
      expect([r.statusCode, r.body]).toEqual([200, '{"ok":true,"applied":4}']);
      const after = stored();
      expect([after["llm"], after["desktop"], (after["app"] as Dict)["max_upload_mb"]]).toEqual([
        { max_requests_per_user: 3 },
        { targets: [] },
        60,
      ]);
      for (const c of SECRETS_MASQUES) expect(dig(after, c), c.join(".")).toEqual(dig(fileWithSecrets(), c));
    });
  });

  describe("a list item written alone", () => {
    const lone = (): Dict => ({ ...fileWithSecrets(), desktop: { targets: machine("solo", 1) } });

    it("its secret-named keys are masked on the file page, parsed or not", async () => {
      write(lone());
      const { body, cfg } = await view();
      expect(body).not.toContain(MARK);
      expect((cfg["desktop"] as Dict)["targets"]).toEqual({
        ...machine("solo", 1),
        agent_token: MASQUE_SECRET,
      });
      write(
        `{"desktop": {"targets": {"name": "solo", "agent_token": "${MARK}t"}}, "metrics": {"scrape_token": "shown"}, "x": `,
      );
      const r = await app.inject({ method: "GET", url: "/api/admin/config-file?type=main" });
      expect((r.json() as { content: string }).content).toBe(
        '{"desktop": {"targets": {"name": "solo", "agent_token": "********"}}, "metrics": {"scrape_token": "shown"}, "x": ',
      );
    });

    it("its token is kept by both save routes when its counterpart is certain, else the save is refused", async () => {
      write(lone());
      const { cfg } = await view();
      expect((await saveFile(cfg)).statusCode).toBe(200);
      expect(dig(stored(), ["desktop", "targets", "agent_token"])).toEqual([true, `${MARK}agent-1`]);
      const before = disk();
      const shownItem = (cfg["desktop"] as Dict)["targets"] as Dict;
      (cfg["desktop"] as Dict)["targets"] = { ...shownItem, name: "renamed" };
      const renamed = await saveFile(cfg);
      expect([renamed.statusCode, (renamed.json() as { detail: string }).detail]).toEqual([
        400,
        "Le jeton de la machine « solo » doit être saisi de nouveau : son nom a changé.",
      ]);
      expect(disk()).toBe(before);
      (cfg["desktop"] as Dict)["targets"] = [{ ...machine("other", 2), agent_token: "typed" }, shownItem];
      expect((await saveFile(cfg)).statusCode).toBe(200);
      expect(tokensOf(stored())).toEqual([
        ["other", "typed"],
        ["solo", `${MARK}agent-1`],
      ]);
      write(lone());
      const asList = await patch([{ path: "desktop.targets", from: shownItem, to: [shownItem] }]);
      expect(asList.statusCode, asList.body).toBe(200);
      expect(tokensOf(stored())).toEqual([["solo", `${MARK}agent-1`]]);
      write(lone());
      const leaf = await patch([
        { path: "desktop.targets.agent_token", from: MASQUE_SECRET, to: MASQUE_SECRET },
        { path: "desktop.targets.os", from: "win", to: "linux" },
      ]);
      expect(leaf.statusCode, leaf.body).toBe(200);
      expect(stored()["desktop"]).toEqual({ targets: { ...machine("solo", 1), os: "linux" } });
    });
  });

  describe("a change through a list", () => {
    it("a change through a list that holds a secret is refused, forced or not, and nothing is written", async () => {
      write(withMachines(machine("win-01", 1)));
      const before = disk();
      for (const path of ["desktop.targets.0", "desktop.targets.0.name"])
        for (const force of [false, true]) {
          const r = await patch([{ path, to: "x" }], force);
          expect([r.statusCode, r.body], path).toEqual([
            400,
            `{"detail":"Élément de liste refusé : ${path}. Modifiez la liste entière.","paths":["${path}"]}`,
          ]);
        }
      expect(disk()).toBe(before);
    });

    it("a change through a list that holds no secret is still written", async () => {
      write(withMachines({ ...machine("win-01", 1), agent_token: "" }));
      const r = await patch([{ path: "desktop.targets.0", to: { name: "x" } }], true);
      expect(r.statusCode, r.body).toBe(200);
    });
  });

  describe("a masked secret without a stored value", () => {
    it("is refused by both routes, never written nor dropped", async () => {
      const cfg = fileWithSecrets();
      delete (cfg["llama"] as Dict)["api_key"];
      plant(cfg, ["voice", "stt", "token"], "");
      write(cfg);
      const before = disk();
      const shown = (await view()).cfg;
      plant(shown, ["llama", "api_key"], MASQUE_SECRET);
      plant(shown, ["voice", "stt", "token"], MASQUE_SECRET);
      const r = await saveFile(shown);
      expect([r.statusCode, (r.json() as { detail: string }).detail]).toEqual([
        400,
        "Secret masqué à saisir de nouveau : llama.api_key, voice.stt.token.",
      ]);
      for (const path of ["llama.api_key", "voice.stt.token"]) {
        const p = await patch([{ path, from: MASQUE_SECRET, to: MASQUE_SECRET }]);
        expect([p.statusCode, (p.json() as { paths: string[] }).paths], path).toEqual([400, [path]]);
      }
      expect(disk()).toBe(before);
    });
  });

  describe("sections and lists holding masked values", () => {
    const withExtra = (): Dict => ({
      ...withMachines(machine("win-01", 1)),
      extra: { note: "n", hosts: [{ name: "h", password: `${MARK}host` }] },
      mcp: { local_servers: { x: { env: { API_KEY: `${MARK}env`, MODE: "m" } } } },
    });

    it("a change replacing or removing a section that holds a masked value is refused, forced or not", async () => {
      write(withExtra());
      const before = disk();
      for (const path of ["desktop", "extra", "mcp.local_servers", "mcp.local_servers.x.env"])
        for (const change of [{ to: {} }, { to: null }, { delete: true }])
          for (const force of [false, true]) {
            const r = await patch([{ path, ...change }], force);
            expect([r.statusCode, r.body], path).toEqual([
              400,
              `{"detail":"Section entière refusée : ${path}. Modifiez les réglages un par un.","paths":["${path}"]}`,
            ]);
          }
      expect(disk()).toBe(before);
    });

    it("a list path and a single value inside such a section are still written, each mask kept", async () => {
      write(withExtra());
      const shown = (await view()).cfg;
      const hosts = dig(shown, ["extra", "hosts"])[1] as Dict[];
      const r = await patch([
        { path: "extra.hosts", from: hosts, to: [...hosts, { name: "k", password: "typed" }] },
        { path: "extra.note", from: "n", to: "m" },
        { path: "mcp.local_servers.x.env.MODE", from: MASQUE_SECRET, to: "typed-mode" },
      ]);
      expect([r.statusCode, r.body]).toEqual([200, '{"ok":true,"applied":3}']);
      expect(stored()["extra"]).toEqual({
        note: "m",
        hosts: [
          { name: "h", password: `${MARK}host` },
          { name: "k", password: "typed" },
        ],
      });
      expect(dig(stored(), ["mcp", "local_servers", "x", "env"])).toEqual([
        true,
        { API_KEY: `${MARK}env`, MODE: "typed-mode" },
      ]);
    });

    it("the console's own flow: a machine added with its token, saved, then another machine edited, saved", async () => {
      write(withMachines(machine("win-01", 1)));
      const shown = targetsOf((await view()).cfg);
      const added = [...shown, { ...machine("win-02", 2), agent_token: "typed" }];
      const first = await patch([{ path: "desktop.targets", from: shown, to: added }]);
      expect(first.statusCode, first.body).toBe(200);
      const edited = [{ ...added[0], os: "linux" }, added[1]];
      const second = await patch([{ path: "desktop.targets", from: added, to: edited }]);
      expect(second.statusCode, second.body).toBe(200);
      expect(tokensOf(stored())).toEqual([
        ["win-01", `${MARK}agent-1`],
        ["win-02", "typed"],
      ]);
    });

    it("an entry below a masked object guards its creation without its value being answered", async () => {
      write(fileWithSecrets());
      const taken = await patch([
        { path: `mcp.local_client_tokens.${MARK}client`, from_absent: true, to: "x" },
      ]);
      expect([taken.statusCode, taken.body.includes(`${MARK}mapping`)]).toEqual([409, false]);
      expect((taken.json() as { conflicts: Dict[] }).conflicts).toEqual([
        { path: `mcp.local_client_tokens.${MARK}client`, current: MASQUE_SECRET },
      ]);
      const free = await patch([{ path: "mcp.local_client_tokens.other", from_absent: true, to: "y" }]);
      expect(free.statusCode, free.body).toBe(200);
    });

    it("a mask left at a place that holds no secret is refused by both routes and never written", async () => {
      write(fileWithSecrets());
      const before = disk();
      const shown = (await view()).cfg;
      plant(shown, ["app", "note"], MASQUE_SECRET);
      const r = await saveFile(shown);
      expect([r.statusCode, (r.json() as { detail: string }).detail]).toEqual([
        400,
        "Valeur masquée refusée à app.note : saisissez la valeur réelle.",
      ]);
      const p = await patch([{ path: "app.note", to: MASQUE_SECRET }]);
      expect([p.statusCode, (p.json() as { paths: string[] }).paths]).toEqual([400, ["app.note"]]);
      plant(shown, ["app", "note"], "n");
      plant(shown, ["mcp", "local_client_tokens"], { t: MASQUE_SECRET });
      const inner = await saveFile(shown);
      expect([inner.statusCode, (inner.json() as { detail: string }).detail]).toEqual([
        400,
        "Valeur masquée refusée à mcp.local_client_tokens : saisissez la valeur réelle.",
      ]);
      expect(disk()).toBe(before);
    });

    it("a token typed for a machine without a unique name is refused at its first save", async () => {
      write(withMachines(machine("win-01", 1)));
      const before = disk();
      const shown = targetsOf((await view()).cfg);
      for (const added of [
        { ...machine("", 2), agent_token: "typed" },
        { ...machine("win-01", 3), agent_token: "typed" },
      ]) {
        const r = await patch([{ path: "desktop.targets", from: shown, to: [...shown, added] }]);
        expect([r.statusCode, (r.json() as { detail: string }).detail]).toEqual([
          400,
          expect.stringContaining("Donnez un nom unique à chaque machine avant d'enregistrer son jeton."),
        ]);
      }
      expect(disk()).toBe(before);
    });

    it("a machine without a unique name is named in the refusal by its place", async () => {
      write(withMachines(machine("dup", 1), machine("dup", 2)));
      const { cfg } = await view();
      const [a, b] = targetsOf(cfg);
      (cfg["desktop"] as Dict)["targets"] = [b, a];
      const r = await saveFile(cfg);
      expect((r.json() as { detail: string }).detail).toBe(
        "Le jeton de la machine n° 1 doit être saisi de nouveau : donnez-lui un nom unique, puis saisissez son jeton. Le jeton de la machine n° 2 doit être saisi de nouveau : donnez-lui un nom unique, puis saisissez son jeton.",
      );
    });
  });

  describe("one masking rule for every secret of the file", () => {
    const rich = (): Dict => ({
      ...fileWithSecrets(),
      rag: { embed: { url: `https://svc:${MARK}url@emb.test:8443/v1`, model: "m1" } },
      mcp: {
        local_servers: {
          x: {
            env: { A: `${MARK}env-a`, B: "" },
            headers: { Authorization: `${MARK}hdr` },
            url: `https://${MARK}user@mcp.test/sse?token=${MARK}q&page=2&api_key=${MARK}k`,
            args: ["srv", "--token", `${MARK}arg`, `--password=${MARK}pw`],
            command: `srv --token ${MARK}cmd`,
          },
        },
      },
      extra: { client_secret: `${MARK}free`, nested: { secret_key: `${MARK}nested` }, budget_tokens: 5 },
      desktop: { targets: [{ ...machine("win-01", 1), secret_key: `${MARK}item` }] },
    });

    it("the file page masks env and headers values, secret-named keys at any depth and URL passwords, nothing else", async () => {
      write(rich());
      const { body, cfg } = await view();
      expect(body).not.toContain(MARK);
      expect(dig(cfg, ["rag", "embed", "url"])).toEqual([true, "https://***@emb.test:8443/v1"]);
      expect(dig(cfg, ["mcp", "local_servers", "x"])).toEqual([
        true,
        {
          env: { A: MASQUE_SECRET, B: "" },
          headers: { Authorization: MASQUE_SECRET },
          url: "https://***@mcp.test/sse?token=***&page=2&api_key=***",
          args: ["srv", "--token", "****", "--password=****"],
          command: "srv --token ****",
        },
      ]);
      expect(cfg["extra"]).toEqual({
        client_secret: MASQUE_SECRET,
        nested: { secret_key: MASQUE_SECRET },
        budget_tokens: 5,
      });
      expect(targetsOf(cfg)[0]).toMatchObject({ secret_key: MASQUE_SECRET, agent_token: MASQUE_SECRET });
      expect(cfg["metrics"]).toEqual({ scrape_token: "shown" });
    });

    it("a save of the file page restores every one of them", async () => {
      write(rich());
      const before = JSON.parse(disk()) as Dict;
      const { cfg } = await view();
      expect((await saveFile(cfg)).statusCode).toBe(200);
      expect(stored()).toEqual(before);
    });

    it("the audit log masks every value the file page masks", () => {
      expect(JSON.stringify(diffConfig({}, rich()))).not.toContain(MARK);
      expect(JSON.stringify(diffConfig(rich(), {}))).not.toContain(MARK);
    });

    it("an address or a command line with a masked part is given back only unchanged", async () => {
      write(rich());
      const written = JSON.parse(disk()) as Dict;
      const kept = await patch([
        { path: "rag.embed.url", from: "https://***@emb.test:8443/v1", to: "https://***@emb.test:8443/v1" },
        { path: "mcp.local_servers.x.command", to: "srv --token ****" },
      ]);
      expect(kept.statusCode, kept.body).toBe(200);
      expect(stored()).toEqual(written);
      const before = disk();
      const changed = await patch([
        { path: "rag.embed.url", to: "https://***@emb.test:8443/v2" },
        { path: "mcp.local_servers.x.args", to: ["srv", "--token", "****", "--verbose"] },
      ]);
      expect([changed.statusCode, (changed.json() as { detail: string }).detail]).toEqual([
        400,
        "Le secret de l'adresse rag.embed.url doit être saisi de nouveau : l'adresse a changé. Le secret masqué dans mcp.local_servers.x.args doit être saisi de nouveau : la valeur a changé.",
      ]);
      expect(disk()).toBe(before);
      const typed = await patch([{ path: "rag.embed.url", to: "https://svc:typed@emb.test:8443/v2" }]);
      expect(typed.statusCode, typed.body).toBe(200);
      expect(dig(stored(), ["rag", "embed", "url"])).toEqual([true, "https://svc:typed@emb.test:8443/v2"]);
    });

    it("a URL password is masked whole, whatever it holds, and given back unchanged", async () => {
      for (const password of ["p@ss", "pa:ss", "p%40ss", "pa/ss", "pa#ss", ""]) {
        const url = `https://svc:${password === "" ? "" : MARK + password}@emb.test:8443/v1`;
        write({ rag: { embed: { url } } });
        const { body, cfg } = await view();
        expect(body, password).not.toContain(MARK);
        expect((await saveFile(cfg)).statusCode, password).toBe(200);
        expect(dig(stored(), ["rag", "embed", "url"]), password).toEqual([true, url]);
        write(`{"rag": {"embed": {"url": "${url}"}}, "x": `);
        const page = await app.inject({ method: "GET", url: "/api/admin/config-file?type=main" });
        expect(page.body, `${password} (does not parse)`).not.toContain(MARK);
      }
    });

    it("an identity provider's token algorithm is a setting, shown", async () => {
      write({ auth: { providers: [{ id: "p", id_token_alg: "RS256" }] } });
      expect(dig((await view()).cfg, ["auth", "providers"])).toEqual([
        true,
        [{ id: "p", id_token_alg: "RS256" }],
      ]);
    });
  });

  describe("a file that does not parse", () => {
    const REFUSAL =
      '{"detail":"config.json est illisible : corrigez-le avant d\'enregistrer, ou saisissez chaque secret masqué."}';

    it("a save of the file page that carries a mask is refused while the stored file does not read, and nothing is written", async () => {
      const broken = `{"rag": {"service_token": "${MARK}s", "embed": {"api_key": "${MARK}e"}}, "desktop": {"targets": [{"name": "w", "agent_token": "${MARK}t"}]}, "x": `;
      write(broken);
      const shown = (
        (await app.inject({ method: "GET", url: "/api/admin/config-file?type=main" })).json() as {
          content: string;
        }
      ).content;
      const repaired = `${shown}1}`;
      for (const content of [
        repaired,
        repaired.replace(`"service_token": "${MASQUE_SECRET}"`, '"service_token": "typed"'),
        JSON.stringify({ desktop: { targets: [{ name: "w", agent_token: MASQUE_SECRET }] } }),
        JSON.stringify({ app: { note: MASQUE_SECRET } }),
      ]) {
        const r = await saveFile(content);
        expect([r.statusCode, r.body], content).toEqual([409, REFUSAL]);
        expect(disk()).toBe(broken);
      }
      write("[]");
      expect((await saveFile(repaired)).body).toBe(REFUSAL);
      expect(disk()).toBe("[]");
    });

    it("every secret-named key is masked by its name alone, whatever comes before it or how it is written", async () => {
      const page = async (text: string): Promise<string> => {
        write(text);
        const r = await app.inject({ method: "GET", url: "/api/admin/config-file?type=main" });
        return (r.json() as { content: string }).content;
      };
      for (const text of [
        `{"note": "unbalanced, "desktop": {"targets": [{"name": "w", "agent_token": "${MARK}a"}]}, "x": `,
        `{"desktop": {"targets": [{"agent\\u005ftoken": "${MARK}b"}]}, "x": `,
        `{'desktop': {'targets': [{'agent_token': '${MARK}c d'}]}, "x": `,
        `{"mcp": {"local_servers": {"x": {"env": {"A": "${MARK}d"}}}}, "u": "http://u:${MARK}e@h/", "x": `,
        `[{"agent_token": "${MARK}f"}]`,
        `{"x": {"tokens": {"${MARK}h": "u"}, "password_policy": {"note": "${MARK}i"}}, "y": `,
        `{"llama": {"api_key": "${MARK}g", "api_key": ""}}`,
      ])
        expect(await page(text), text).not.toContain(MARK);
    });

    it("command options are masked in a file that does not parse, string and list forms, whatever breaks it", async () => {
      const servers = (q: string): string =>
        `{${q}mcp${q}: {${q}x${q}: {${q}command${q}: ${q}srv --token ${MARK}c1 --password=${MARK}c2${q}, ${q}args${q}: [${q}--token${q}, ${q}${MARK}a1${q}, ${q}--password=${MARK}a2${q}]`;
      for (const text of [
        `${servers('"')}}}, }`,
        `${servers('"')}}}, "note": "unterminated`,
        `// it's the configuration\n${servers('"')}}}}`,
        `${servers("'")}}}}`,
      ]) {
        write(text);
        const r = await app.inject({ method: "GET", url: "/api/admin/config-file?type=main" });
        expect(r.body, text).not.toContain(MARK);
      }
      write(`${servers('"')}}}, }`);
      const page = (
        (await app.inject({ method: "GET", url: "/api/admin/config-file?type=main" })).json() as {
          content: string;
        }
      ).content;
      expect(page).toContain('"args": ["--token","****","--password=****"]');
    });

    it("a save of the file page with every value typed replaces a file that does not parse", async () => {
      write(`{"llama": {"api_key": "${MARK}k"}, "x": `);
      const r = await saveFile(JSON.stringify({ llama: { api_key: "typed" }, x: 1 }));
      expect([r.statusCode, r.body]).toEqual([200, '{"ok":true}']);
      expect(stored()).toEqual({ llama: { api_key: "typed" }, x: 1 });
    });
  });
});
