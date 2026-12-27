// SPDX-License-Identifier: MIT
/** apps/core/test/appearance/enforced-skin.test.ts — `skins.enforced`: every account gets the default skin and keeps its own choice stored; the default skin the pages carry for the pre-render script. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { getUserSettings, mergeUserSettings } from "@elpis/auth";
import { config, invalidateConfigCache } from "@elpis/config";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";
import { persoActif } from "../../src/appearance/comptes-perso";
import { setState } from "../../src/appearance/ecritures";
import { listSkins, pageSkin } from "../../src/appearance/skins";

let core: CoreDeTest;
let cookie = "";
let uid = 0;

/** Writes the `skins` section of config.json, read again at once. */
function setSkins(section: Record<string, unknown>): void {
  writeFileSync(config.CONFIG_JSON_PATH, JSON.stringify({ skins: section }));
  invalidateConfigCache();
}
const get = async <T>(url: string): Promise<T> =>
  (await core.app.inject({ method: "GET", url, headers: { cookie } })).json<T>();
const settings = () => get<{ skin: string; skin_palette: string; dark_mode: boolean }>("/api/settings");
const save = async (payload: object): Promise<number> =>
  (await core.app.inject({ method: "PUT", url: "/api/settings", headers: { cookie }, payload })).statusCode;
const stored = async (): Promise<unknown[]> => {
  const s = await getUserSettings(core.base, uid, () => undefined);
  return [s["skin"], s["skin_palette"]];
};

beforeAll(async () => {
  core = await demarrerCore("main");
  uid = await creerCompte(core.base, "ada", "mdp-de-ada-1");
  cookie = await core.connecter("ada", "mdp-de-ada-1");
});
afterEach(() => setSkins({}));
afterAll(() => core.fermer());

describe("skins.enforced", () => {
  it("the account gets the default skin; its own choice stays stored and comes back", async () => {
    await save({ skin: "elpis", skin_palette: "argile" });
    setSkins({ default: "terminal", enforced: true });
    expect(await settings()).toMatchObject({ skin: "terminal", skin_palette: "" });
    expect(await save({ skin: "alize", skin_palette: "x", dark_mode: true })).toBe(200);
    expect(await settings()).toMatchObject({ skin: "terminal", skin_palette: "", dark_mode: true });
    expect(await stored()).toEqual(["elpis", "argile"]);
    setSkins({ default: "terminal" });
    expect(await settings()).toMatchObject({ skin: "elpis", skin_palette: "argile" });
  });

  it("an account on a personal skin or on a former merged skin gets it too", async () => {
    setSkins({ default: "alize", enforced: true });
    for (const skin of ["perso:mon-style", "parchemin", "", 5]) {
      await mergeUserSettings(core.base, uid, (s) => {
        s["skin"] = skin;
        delete s["skin_palette"];
      });
      expect(await settings(), String(skin)).toMatchObject({ skin: "alize", skin_palette: "" });
    }
  });

  it("the enforced skin keeps its own colours, or those the default asks for", async () => {
    await mergeUserSettings(core.base, uid, (s) => {
      s["skin"] = "elpis";
      s["skin_palette"] = "argile";
    });
    setSkins({ default: "elpis", enforced: true });
    expect((await settings()).skin_palette).toBe("");
    setSkins({ default: "parchemin", enforced: true });
    expect(await settings()).toMatchObject({ skin: "elpis", skin_palette: "argile" });
  });

  it("only that skin is offered, without palettes, and personal skins are off", async () => {
    setSkins({ default: "elpis", enforced: true });
    const offered = await get<{ skins: Record<string, unknown>[]; default: string }>("/api/skins");
    expect(offered.default).toBe("elpis");
    expect(offered.skins.map((s) => s["id"])).toEqual(["elpis"]);
    expect(offered.skins[0]).not.toHaveProperty("palettes");
    expect(persoActif()).toBe(false);
    const personal = await core.app.inject({ method: "GET", url: "/api/skins/perso", headers: { cookie } });
    expect(personal.statusCode).toBe(403);
  });

  it("the console still lists every skin with the state it will have again", () => {
    const states = () => listSkins(true).map((s) => [s["id"], s["enabled"], "palettes" in s]);
    setSkins({ default: "elpis", enabled: { terminal: false } });
    const before = states();
    setSkins({ default: "elpis", enabled: { terminal: false }, enforced: true });
    expect(states()).toEqual(before);
  });

  it("the state write changes this key alone, and leaves it alone when it is not given", async () => {
    const written = () =>
      (JSON.parse(readFileSync(config.CONFIG_JSON_PATH, "utf-8")) as { skins: object }).skins;
    setSkins({ default: "alize", enabled: { kiki: false }, user_max: 3 });
    await setState(null, null, true);
    expect(written()).toEqual({ default: "alize", enabled: { kiki: false }, user_max: 3, enforced: true });
    await setState(null, "terminal");
    expect(written()).toMatchObject({ default: "terminal", enforced: true });
    await setState(null, null, false);
    expect(written()).toMatchObject({ default: "terminal", enforced: false });
  });
});

describe("the default skin the pages carry", () => {
  /** The page's own copy, as the pre-render script reads it. */
  const carried = async (): Promise<unknown> => {
    const html = (await core.app.inject({ method: "GET", url: "/" })).body;
    const raw = /<template id="elpis-habillages" data-skin="([^"]*)">/.exec(html)?.[1] ?? "";
    return JSON.parse(raw.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  };

  it("follows the console without restart: id, palette, dark base, enforced or not", async () => {
    expect(await carried()).toEqual({ id: "olivia", p: "", b: false, f: [], enforced: false });
    setSkins({ default: "emeraude", enforced: true });
    expect(await carried()).toEqual({ id: "emeraude", p: "", b: true, f: [], enforced: true });
    setSkins({ default: "parchemin" });
    expect(await carried()).toMatchObject({ id: "elpis", p: "argile" });
    setSkins({ default: "" });
    expect(await carried()).toMatchObject({ id: "" });
  });

  it("an imported default brings its served stylesheet", () => {
    const folder = join(config.SKINS_DIR, "brume");
    mkdirSync(folder, { recursive: true });
    const manifest = { id: "brume", label: "Brume", swatch: ["#111", "#222", "#333"], tokens: { light: {} } };
    writeFileSync(join(folder, "skin.json"), JSON.stringify(manifest));
    setSkins({ default: "brume" });
    expect(pageSkin()).toMatchObject({ id: "brume", b: false });
    expect(pageSkin()["f"]).toEqual([expect.stringMatching(/^\/api\/skins\/brume\/skin\.css\?v=\w+$/)]);
  });
});
