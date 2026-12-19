// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser.test.ts — famille browser de l'hôte : outils du golden, mémoire AX éteinte sans base de l'hôte, propriétaire imposé à chaque requête et propriété posée par l'outil, reprises et erreurs de pw_wait, onglets (switch, onglet actif rappelé), forme de pw_session health. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { compilerSchema, meilleureErreur } from "@elpis/mcp";
import { getPwSessionOwner, jugeRelaisBac, pwOwner } from "@elpis/browser";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import type { ConnexionEnMemoire } from "@elpis/mcp-tools";
import goldenBrowser from "../src/mcp/browser/browser.golden.json" with { type: "json" };
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ClientBrut } from "@elpis/mcp-tools/test";
import { familleBrowser } from "../src/mcp/browser";
import { injectionsNavigateurBac } from "../src/mcp/browser/bac";
import { journalMuet } from "./aides";
import { FauxNavigateur, SESSION, SITE } from "./faux-navigateur";

const dossier = mkdtempSync(path.join(tmpdir(), "elpis-browser-"));
let faux: FauxNavigateur;
const ouvertes: ConnexionEnMemoire[] = [];

beforeAll(async () => {
  faux = await FauxNavigateur.demarrer();
});

afterEach(async () => {
  for (const c of ouvertes.splice(0)) await c.fermer();
  vi.unstubAllEnvs();
  faux.reinitialiser();
});

afterAll(async () => {
  FauxNavigateur.debrancher();
  await faux.arreter();
  rmSync(dossier, { recursive: true, force: true });
});

/** Client en mémoire de la famille telle que l'hôte la sert (base de l'hôte non ouverte : mémoire AX éteinte). */
async function client(): Promise<ClientBrut> {
  faux.brancher();
  vi.stubEnv("PW_OWNERS_DIR", path.join(dossier, "owners"));
  const serveur = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  serveur.enregistrerFamille("browser", familleBrowser({ journal: journalMuet }).outils);
  const c = await ouvrirEnMemoire(serveur);
  ouvertes.push(c);
  const b = new ClientBrut(c.transport);
  await b.demarrer();
  await b.initialiser();
  return b;
}

const contenu = (r: Dict): Dict => r["structuredContent"] as Dict;
const texte = (r: Dict): string => ((r["content"] as Dict[])[0] as Dict)["text"] as string;

describe("famille browser servie par l'hôte", () => {
  it("les 14 outils du golden, dans l'ordre d'enregistrement, définitions identiques", async () => {
    const b = await client();
    const liste = ((await b.requete("tools/list"))["result"] as Dict)["tools"] as Dict[];
    expect(liste.map((t) => t["name"])).toEqual(Object.keys(goldenBrowser.fonctions));
    expect(liste).toEqual(expect.arrayContaining(goldenBrowser.outils as Dict[]));
  });

  it("sans base de l'hôte : pw_memory refusé, pw_act sans relevé d'URL avant ni après le geste", async () => {
    const b = await client();
    expect(texte(await b.appeler("pw_memory", { action: "sites" }, { username: "bob" }))).toContain(
      '"error":"ax_memory_unavailable"',
    );
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    faux.vues.length = 0;
    await b.appeler(
      "pw_act",
      { session_id: SESSION, action: "click", target: "role=link|name=Produits" },
      { username: "bob" },
    );
    expect(faux.vues.map((v) => `${v.methode} ${v.chemin}`)).toEqual(["POST /action", "GET /smart_inspect"]);
  });

  it("pw_chain : une cible sans clé part en sélecteur de repli, une cible DSL garde son rang (nth)", async () => {
    const b = await client();
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    faux.vues.length = 0;
    await b.appeler(
      "pw_chain",
      {
        session_id: SESSION,
        actions: [
          { action: "wait", target: "#resultats" },
          { action: "click", target: "role=button|name=Remove|nth=2" },
        ],
      },
      { username: "bob" },
    );
    const chaine = faux.vues.find((v) => v.chemin === "/chain")!;
    const etapes = (JSON.parse(chaine.corps) as { actions: Dict[] }).actions;
    expect(etapes[0]).toMatchObject({ type: "wait", selector: "#resultats" });
    expect(etapes[0]).not.toHaveProperty("target");
    expect(etapes[1]).toMatchObject({ type: "click", by_role: "button", by_name: "Remove", nth: 2 });
  });

  it("captures demandées par le core (_meta) : en-tête sur la requête de l'outil, jamais sur sa page jointe ; vision à pw_page inspect seulement", async () => {
    const b = await client();
    const meta = { username: "bob", web_captures: "1", vision: "1" };
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, meta);
    faux.captures.length = 0;
    await b.appeler(
      "pw_act",
      { session_id: SESSION, action: "click", target: "role=link|name=Produits" },
      meta,
    );
    await b.appeler("pw_page", { session_id: SESSION, action: "inspect", level: "lite" }, meta);
    await b.appeler("pw_find", { session_id: SESSION }, meta);
    // skip_screenshot=true demandé par le modèle : aucune image, celle de la vision comprise.
    await b.appeler("pw_page", { session_id: SESSION, action: "inspect", skip_screenshot: true }, meta);
    expect(faux.captures).toEqual([
      ["/action", "1", null],
      ["/smart_inspect", null, null],
      ["/smart_inspect", "1", "1"],
      ["/smart_inspect", "1", null],
      ["/smart_inspect", "1", null],
    ]);
    faux.captures.length = 0;
    await b.appeler(
      "pw_act",
      { session_id: SESSION, action: "click", target: "role=link|name=Produits" },
      { username: "bob" },
    );
    await b.appeler(
      "pw_page",
      { session_id: SESSION, action: "inspect" },
      { username: "bob", web_captures: "0" },
    );
    expect(faux.captures).toEqual([
      ["/action", null, null],
      ["/smart_inspect", null, null],
      ["/smart_inspect", null, null],
    ]);
  });

  it("propriétaire du compte (nom assaini) imposé à chaque requête ; la session ouverte est enregistrée à son nom", async () => {
    const b = await client();
    const r = await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "rené" });
    expect(contenu(r)).toMatchObject({ result: { session_id: SESSION } });
    expect(await getPwSessionOwner(SESSION)).toBe("ren");
    await b.appeler("pw_page", { session_id: SESSION, action: "tabs" }, { username: "rené" });
    await b.appeler("pw_page", { session_id: SESSION, action: "text" }, { username: "rené" });
    const owner = pwOwner("ren");
    for (const v of faux.vues)
      expect(
        v.methode === "GET"
          ? new URLSearchParams(v.requete).get("owner")
          : (JSON.parse(v.corps) as Dict)["owner"],
      ).toBe(owner);
    expect(
      texte(await b.appeler("pw_page", { session_id: SESSION, action: "tabs" }, { username: "alice" })),
    ).toContain("belongs to another user");
  });

  it("pw_wait : session occupée (423, 429) réessayée, 404 et 410 rendus, service absent signalé", async () => {
    const b = await client();
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    const attendre = (): Promise<Dict> =>
      b.appeler(
        "pw_wait",
        { session_id: SESSION, target: "css=.x", condition: "visible" },
        { username: "bob" },
      );
    faux.imposees.set("POST /wait_for_dynamic", [
      [423, {}],
      [429, {}],
      [200, { status: "met", via: "locator" }],
    ]);
    expect(contenu(await attendre())["result"]).toMatchObject({ ok: true, status: "met", via: "locator" });
    expect(faux.vues.filter((v) => v.chemin === "/wait_for_dynamic")).toHaveLength(3);
    faux.imposees.set("POST /wait_for_dynamic", [[404, {}]]);
    expect(texte(await attendre())).toContain('"error":"session_not_found"');
    faux.imposees.set("POST /wait_for_dynamic", [[410, {}]]);
    expect(texte(await attendre())).toContain('"error":"session_expired"');
    faux.imposees.set("POST /wait_for_dynamic", [[500, { error: { cause: "x" } }]]);
    expect(texte(await attendre())).toContain(`"message":"wait failed (500)"`);
    injectionsNavigateurBac.service = () => faux.absent;
    expect(texte(await attendre())).toContain('"message":"connection_refused"');
  });

  it("pw_wait seconds : pause bornée par PLAYWRIGHT_WAIT_MAX_S, sans session ni service", async () => {
    const b = await client();
    vi.stubEnv("PLAYWRIGHT_WAIT_MAX_S", "0");
    const t0 = performance.now();
    const r = contenu(await b.appeler("pw_wait", { seconds: 30 }, { username: "bob" }))["result"];
    expect(r).toMatchObject({ ok: true, mode: "duration" });
    expect(performance.now() - t0).toBeLessThan(5_000);
    expect(faux.vues).toEqual([]);
  });

  it("pw_page tab_new : switch=true transmis au service ; sans lui, le corps d'origine (url seule)", async () => {
    const b = await client();
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    faux.vues.length = 0;
    await b.appeler(
      "pw_page",
      { session_id: SESSION, action: "tab_new", value: `${SITE}/a` },
      { username: "bob" },
    );
    await b.appeler(
      "pw_page",
      { session_id: SESSION, action: "tab_new", value: `${SITE}/b`, switch: true },
      { username: "bob" },
    );
    expect(faux.vues.filter((v) => v.chemin === "/new_tab").map((v) => JSON.parse(v.corps) as Dict)).toEqual([
      { session_id: SESSION, url: `${SITE}/a`, owner: "bob" },
      { session_id: SESSION, url: `${SITE}/b`, switch: true, owner: "bob" },
    ]);
  });

  it("pw_page extract et text : max, offset et level='full' (couleurs) transmis ; eval rendu tel que le service l'a plafonné", async () => {
    const b = await client();
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    faux.vues.length = 0;
    const page = (args: Dict): Promise<Dict> =>
      b.appeler("pw_page", { session_id: SESSION, ...args }, { username: "bob" });
    await page({ action: "extract", target: "css=#t", max: 20, offset: 40, level: "full" });
    await page({ action: "extract" });
    await page({ action: "text", offset: 20000 });
    const corps = faux.vues
      .filter((v) => v.chemin === "/extract_table" || v.chemin === "/extract_text")
      .map((v) => JSON.parse(v.corps) as Dict);
    expect(corps).toEqual([
      { session_id: SESSION, max_rows: 20, offset: 40, selector: "#t", styles: true, owner: "bob" },
      { session_id: SESSION, max_rows: 50, offset: 0, owner: "bob" },
      { session_id: SESSION, offset: 20000, owner: "bob" },
    ]);
    vi.stubEnv("PLAYWRIGHT_EVAL_MAX_CHARS", "100");
    const r = contenu(await page({ action: "eval", value: "grand" }))["result"] as Dict;
    expect(r["result"]).toBe("x".repeat(150));
  });

  it("pw_mock add : is_regex transmis (faux par défaut), url_pattern exigé avant tout appel", async () => {
    const b = await client();
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    faux.vues.length = 0;
    const mock = (args: Dict): Promise<Dict> =>
      b.appeler("pw_mock", { session_id: SESSION, action: "add", ...args }, { username: "bob" });
    await mock({ url_pattern: "/api/.*\\?id=\\d+$", is_regex: true });
    await mock({ url_pattern: "/api/users", status: 500 });
    expect(texte(await mock({}))).toContain("is_regex=true");
    expect(faux.vues.map((v) => JSON.parse(v.corps) as Dict)).toEqual([
      expect.objectContaining({ url_pattern: "/api/.*\\?id=\\d+$", is_regex: true, status: 200, times: -1 }),
      expect.objectContaining({ url_pattern: "/api/users", is_regex: false, status: 500 }),
    ]);
  });

  it("pw_visual : masques transmis sans le préfixe css=, absents sans masque", async () => {
    const b = await client();
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    faux.vues.length = 0;
    const visuel = (args: Dict): Promise<Dict> =>
      b.appeler("pw_visual", { session_id: SESSION, name: "accueil", ...args }, { username: "bob" });
    await visuel({ mask: ["css=#horloge", ".pub"] });
    await visuel({});
    const [a, c] = faux.vues.filter((v) => v.chemin === "/visual").map((v) => JSON.parse(v.corps) as Dict);
    expect(a).toMatchObject({ name: "accueil", mask: ["#horloge", ".pub"] });
    expect(c).not.toHaveProperty("mask");
  });

  it("pw_visual: the threshold and the name as the service receives them", async () => {
    const b = await client();
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    faux.vues.length = 0;
    await b.appeler("pw_visual", { session_id: SESSION, name: "été", threshold: 1 }, { username: "bob" });
    expect(faux.vues.filter((v) => v.chemin === "/visual").map((v) => v.corps)).toEqual([
      '{"session_id":"sessAAAA1111","name":"été","threshold":1,"update":false,"owner":"bob"}',
    ]);
  });

  it("pw_act : délai dépassé sur une session à plusieurs onglets, onglet actif rappelé (lu sur /sessions) ; un seul onglet : message inchangé", async () => {
    const b = await client();
    await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
    const clic = async (): Promise<Dict> =>
      JSON.parse(
        texte(
          await b.appeler(
            "pw_act",
            { session_id: SESSION, action: "click", target: "css=#x", observe: false },
            { username: "bob" },
          ),
        ),
      ) as Dict;
    const delai: [number, Dict] = [500, { error: "locator.click: Timeout 10000ms exceeded." }];
    const sessions = (tabs: number): [number, Dict] => [
      200,
      { sessions: [{ session_id: SESSION, tabs, active_tab: 0, url: `${SITE}/` }] },
    ];
    faux.imposees.set("POST /action", [delai, delai]);
    faux.imposees.set("GET /sessions", [sessions(2), sessions(1)]);
    expect(await clic()).toMatchObject({
      ok: false,
      message: `locator.click: Timeout 10000ms exceeded. [Actions run on tab index 0 of 2 tabs (${SITE}/): pw_page(action="tabs") lists them, pw_page(action="tab_switch", index=N) switches.]`,
      active_tab: 0,
      total_tabs: 2,
    });
    expect(await clic()).toMatchObject({ ok: false, message: "locator.click: Timeout 10000ms exceeded." });
  });

  it("adresse refusée par le profil du bac : le modèle lit ce que refuse le réseau, jamais l'identifiant du profil", async () => {
    const b = await client();
    injectionsNavigateurBac.juge = () =>
      jugeRelaisBac(() => ({ id: "profil_2", mode: "none", ips: [], domains: [], ports: [] }));
    const r = await b.appeler(
      "pw_session",
      { action: "start", url: "https://example.org/" },
      { username: "bob" },
    );
    expect(JSON.parse(texte(r))).toMatchObject({
      ok: false,
      error: "url_blocked",
      message:
        "Address refused by the browser policy: the sandbox network is none: only sites served inside the " +
        "sandbox (localhost) are reachable. URL: https://example.org/.",
    });
    expect(texte(r)).not.toMatch(/profil_2|profile '/u);
    expect(faux.vues).toEqual([]);
  });

  it("pw_session health : la forme du service (sessions = liste du compte) passe la validation du client du core ; l'ancienne (sessions = nombre) non", async () => {
    const b = await client();
    const schema = (goldenBrowser.outils as Dict[]).find((o) => o["name"] === "pw_session")?.["outputSchema"];
    const valider = compilerSchema(schema);
    const sante = async (corps: Dict): Promise<unknown> => {
      faux.imposees.set("GET /health", [[200, corps]]);
      return contenu(await b.appeler("pw_session", { action: "health" }, { username: "bob" }));
    };
    const commun = { ok: true, service: "browser", status: "running", engine: "chromium" };
    expect(
      meilleureErreur(valider, schema, await sante({ ...commun, sessions: 2, session_list: [] })),
    ).not.toBeNull();
    expect(
      meilleureErreur(
        valider,
        schema,
        await sante({ ...commun, sessions: [{ id: "abcd1234…", tabs: 2, active_tab: 0 }], session_count: 2 }),
      ),
    ).toBeNull();
  });

  it("pw_session save_state: a state of any size is kept whole by the host, loaded back, and none of it reaches the model", async () => {
    const restore = surchargerConfig({ SANDBOX_DIR: path.join(dossier, "sb") });
    try {
      const b = await client();
      const call = async (args: Dict): Promise<string> =>
        texte(await b.appeler("pw_session", args, { username: "bob" }));
      const cookies = Array.from({ length: 300 }, (_, i) => ({
        name: `c${i}`,
        value: `COOKIE-${"v".repeat(400)}`,
      }));
      const state = {
        cookies,
        origins: [{ origin: SITE, localStorage: [{ name: "k", value: "L".repeat(60_000) }] }],
      };
      await call({ action: "start", url: `${SITE}/` });
      faux.imposees.set("POST /save_state", [
        [200, { status: "saved", state_id: SESSION, state }],
        [200, { status: "saved", partial: cookies }],
        [403, { error: "Not saved.", code: "secret_session_not_saved" }],
      ]);
      const save = { action: "save_state", session_id: SESSION };
      expect(JSON.parse(await call(save))).toEqual({ status: "saved", state_id: SESSION });
      const lost = await call(save);
      expect(lost).toContain('"error":"state_not_saved"');
      expect(lost).not.toContain("COOKIE");
      expect(await call(save)).toContain('"error":"secret_session_not_saved"');
      faux.vues.length = 0;
      await call({ action: "start", url: `${SITE}/`, load_state_id: SESSION });
      const sent = JSON.parse(faux.vues.find((v) => v.chemin === "/start")?.corps ?? "{}") as Dict;
      expect(sent["storage_state"]).toEqual(state);
      faux.vues.length = 0;
      const unknown = await call({ action: "start", url: `${SITE}/`, load_state_id: "0f8fad5b-none" });
      expect(unknown).toContain('"error":"state_not_found"');
      expect(faux.vues).toEqual([]);
    } finally {
      restore();
    }
  });
});
