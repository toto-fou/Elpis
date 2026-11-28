// SPDX-License-Identifier: MIT
/** apps/core/test/relay/readers-characterization.test.ts — what the relay reads from preview tokens, placement rows, tool host replies and the registered sandbox choice, form by form. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { remplacerBase } from "../../src/base";
import { checkPreviewToken, makePreviewToken } from "../../src/relay/apercu";
import { hostFromSpec } from "../../src/relay/hotes";
import { enregistrerChoixBac } from "../../src/relay/identite";
import { countsByHost, leastLoaded, placementOf } from "../../src/relay/placement";
import { ouvrirSessionHistorique } from "../../src/relay/services";
import { FauxToolhost, JETON, journalTest, lignes, monterBanc } from "./aides";
import type { Banc } from "./aides";

const SECRET = "secret-of-the-characterization";
const NOW = 1_800_000_000;
const options = { secret: SECRET, maintenant: NOW };

describe("preview token: how the owner is read from the text", () => {
  const [issued, exp] = makePreviewToken(7, 3600, options);
  const sig = issued.split("-")[2] ?? "";

  it("the token the relay issues is read back as its owner", () => {
    expect(issued).toBe(`7-${exp}-${sig}`);
    expect(checkPreviewToken(issued, options)).toBe(7);
  });

  // form of the owner text (same expiry and signature) -> owner
  const FORMS: [string, number | null][] = [
    ["7", 7],
    ["+7", null],
    [" 7", null],
    ["07", null],
    ["٧", null],
    ["7_0", null],
    ["8", null],
    ["-7", null],
    ["", null],
    ["a", null],
    ["7.0", null],
  ];
  it.each(FORMS)("owner text %j", (owner, expected) => {
    expect(checkPreviewToken(`${owner}-${exp}-${sig}`, options)).toBe(expected);
  });

  const EXPIRY_FORMS: [string, number | null][] = [
    [String(exp), 7],
    [`+${exp}`, null],
    [`0${exp}`, null],
    [String(exp + 1), null],
    ["x", null],
    ["", null],
  ];
  it.each(EXPIRY_FORMS)("expiry text %j", (expiry, expected) => {
    expect(checkPreviewToken(`7-${expiry}-${sig}`, options)).toBe(expected);
  });

  it("expired and truncated tokens are refused", () => {
    expect(checkPreviewToken(issued, { ...options, maintenant: exp + 1 })).toBeNull();
    expect(checkPreviewToken(issued.slice(0, -1), options)).toBeNull();
  });
});

describe("tool host entry: the host a manifest entry describes", () => {
  const FORMS: [string, Record<string, unknown>, Record<string, unknown> | null][] = [
    [
      "loopback url",
      { url: "http://127.0.0.1:8765", token: "t" },
      { url: "http://127.0.0.1:8765", token: "t", relay: false },
    ],
    [
      "remote url, slashes cut",
      { url: " https://vm:8765/// ", token: "t" },
      { url: "https://vm:8765", token: "t", relay: true },
    ],
    [
      "relay forced on loopback",
      { url: "http://localhost", relay: true },
      { url: "http://localhost", token: "", relay: true },
    ],
    [
      "relay switched off remote",
      { url: "https://vm", relay: false },
      { url: "https://vm", token: "", relay: false },
    ],
    ["no token", { url: "https://vm" }, { url: "https://vm", token: "", relay: true }],
    ["blank url", { url: "  ", token: "t" }, null],
    ["no url", { token: "t" }, null],
  ];
  it.each(FORMS)("%s", (_name, spec, expected) => {
    expect(hostFromSpec("h", spec)).toEqual(expected === null ? null : { id: "h", ...expected });
  });
});

describe("placement rows", () => {
  let fermer: () => Promise<void>;
  let run: (sql: string, params?: (string | number)[]) => Promise<unknown>;

  beforeEach(async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    remplacerBase(t.base);
    fermer = () => t.fermer();
    run = (sql, params) => t.base.run(sql, params);
  });
  afterEach(async () => {
    remplacerBase(undefined);
    await fermer();
  });

  it("placementOf reads the host id of the account, null without a row", async () => {
    await run(
      "INSERT INTO sandbox_placements(user_id, host_id, created_at, updated_at) VALUES (1, 'a', 0, 0)",
    );
    await run("INSERT INTO sandbox_placements(user_id, host_id, created_at, updated_at) VALUES (2, 7, 0, 0)");
    expect(await placementOf(1)).toBe("a");
    expect(await placementOf(2)).toBe("7");
    expect(await placementOf(3)).toBeNull();
  });

  it("countsByHost counts the accounts of each host", async () => {
    for (const [uid, host] of [
      [1, "a"],
      [2, "a"],
      [3, "b"],
    ] as const)
      await run(
        "INSERT INTO sandbox_placements(user_id, host_id, created_at, updated_at) VALUES (?, ?, 0, 0)",
        [uid, host],
      );
    expect([...(await countsByHost())]).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
  });

  it("leastLoaded takes the host with the fewest accounts, declaration order breaking ties", async () => {
    for (const [uid, host] of [
      [1, "a"],
      [2, "a"],
    ] as const)
      await run(
        "INSERT INTO sandbox_placements(user_id, host_id, created_at, updated_at) VALUES (?, ?, 0, 0)",
        [uid, host],
      );
    const hosts = new Map([
      ["a", { url: "http://a" }],
      ["b", { url: "http://b" }],
      ["c", { url: " " }],
    ]);
    expect(await leastLoaded(hosts, "fallback")).toBe("b");
    expect(await leastLoaded(new Map([["c", { url: "" }]]), "fallback")).toBe("fallback");
  });
});

describe("registered sandbox choice (reply of POST /api/sandbox/me)", () => {
  let fermer: () => Promise<void>;
  let settings: () => Promise<string | null>;

  const body = (value: unknown): Uint8Array =>
    Buffer.from(typeof value === "string" ? value : JSON.stringify(value));

  beforeEach(async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await t.base.run(
      "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin, settings_json) VALUES (5, 'u5', 's', 'h', 0, 0, ?)",
      ['{"theme": "x"}'],
    );
    remplacerBase(t.base);
    fermer = () => t.fermer();
    settings = async () =>
      (await t.base.get<{ settings_json: string | null }>("SELECT settings_json FROM users WHERE id=5"))
        ?.settings_json ?? null;
  });
  afterEach(async () => {
    remplacerBase(undefined);
    await fermer();
  });

  const reply = (ok: unknown): unknown => ({ ok, mode: "docker", network_profile_id: "isolated" });
  // ok value -> is the choice registered
  const OK_FORMS: [unknown, boolean][] = [
    [true, true],
    [1, false],
    ["yes", false],
    [[1], false],
    [false, false],
    [0, false],
    ["", false],
    [null, false],
  ];
  it.each(OK_FORMS)("ok = %j", async (ok, registered) => {
    await enregistrerChoixBac(5, body(reply(ok)));
    expect((await settings())?.includes("sandbox_mode") ?? false).toBe(registered);
  });

  const OTHER_FORMS: [string, unknown][] = [
    ["mode folder", { ok: true, mode: "folder", network_profile_id: "isolated" }],
    ["profile not text", { ok: true, mode: "docker", network_profile_id: 5 }],
    ["profile unknown", { ok: true, mode: "docker", network_profile_id: "nope" }],
    ["no profile", { ok: true, mode: "docker" }],
    ["array", [1]],
    ["not json", "{"],
  ];
  it.each(OTHER_FORMS)("%s is not registered", async (_name, value) => {
    await enregistrerChoixBac(5, body(value));
    expect(await settings()).toBe('{"theme": "x"}');
  });

  it("a registered choice keeps the other keys of the row", async () => {
    await enregistrerChoixBac(5, body(reply(true)));
    expect(JSON.parse((await settings()) ?? "{}")).toEqual({
      theme: "x",
      sandbox_mode: "docker",
      network_profile_id: "isolated",
    });
  });
});

describe("history session reply", () => {
  let banc: Banc;
  let hote: FauxToolhost;
  const journal = journalTest.child({ domaine: "sandbox-relay" });

  beforeEach(async () => {
    lignes.length = 0;
    hote = await new FauxToolhost().demarrer();
    banc = await monterBanc();
    banc.manifeste({ main: { url: hote.url, token: JETON } });
  });
  afterEach(async () => {
    await banc.fermer();
    await hote.arreter();
  });

  // reply body -> session id
  const FORMS: [string, string | null][] = [
    ['{"ok": true, "id": "s1"}', "s1"],
    ['{"ok": 1, "id": "s1"}', null],
    ['{"ok": "yes", "id": "s1"}', null],
    ['{"ok": true, "id": 5}', null],
    ['{"ok": true, "id": ""}', null],
    ['{"ok": true, "id": null}', null],
    ['{"ok": true}', null],
    ['{"ok": false, "id": "s1"}', null],
    ['{"id": "s1"}', null],
    ["[1]", null],
  ];
  it.each(FORMS)("%s", async (corps, expected) => {
    hote.traitements.set("/internal/file-history/session", (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(corps);
    });
    expect(await ouvrirSessionHistorique(1, { journal })).toBe(expected);
  });
});
