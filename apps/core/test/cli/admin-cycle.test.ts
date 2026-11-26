// SPDX-License-Identifier: MIT
/** apps/core/test/cli/admin-cycle.test.ts — /api/admin/restart, restart-self et cache/invalidate rejoués contre le routeur admin Python (vecteurs), rechargement par le cycle de vie. */
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";

import { pyJsonLoads } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { jetonInterne } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { CycleDeVie, DELAI_ARRET_MS } from "../../src/cycle";
import { SystemEvents } from "../../src/events";
import type { Message } from "../../src/events";
import { creerFamilleAdminCycle } from "../../src/admin/routes-cycle";
import {
  activeGenerations,
  annulerRechargement,
  lireGenerationsMain,
  planifierRechargement,
  redemarrerMainPuisSoi,
  urlMainInterneBrute,
  urlMainRedemarrage,
} from "../../src/ops/redemarrage";
import { verrousChat } from "../../src/turn/etat";
import { appTest, journalMuet, lignesJournal } from "../aides";
import { journalDeTest } from "../audit-log/aides-journal";
import { comptesDeTest, gardesDeTest, SECRET } from "./aides";

type Vue = { statut: number; corps: unknown };
const V = pyJsonLoads(readFileSync(new URL("../vecteurs/admin-cycle.json", import.meta.url), "utf-8")) as {
  reponses_main: ([number, string] | null)[];
  ids: Record<string, number>;
  sortie: {
    gardes: [string | null, Vue, Vue][];
    restart: { main: [number, string] | null; reponse: Vue; recues: [string, string][] }[];
    restart_public: { statut: number; ok: boolean; cles: string[] };
    restart_self: { hote: string; entetes: Record<string, string> | null; reponse: Vue; planifie: number }[];
    cache: Vue[];
  };
};

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Attend qu'un état soit atteint (sondé toutes les 5 ms), au plus 5 s : jamais un délai fixe sous charge. */
async function attendreQue(etat: () => boolean, maxMs = 5_000): Promise<void> {
  const fin = performance.now() + maxMs;
  while (!etat()) {
    if (performance.now() > fin) throw new Error("état jamais atteint");
    await attendre(5);
  }
}

/** Faux main : rejoue les réponses scriptées, note méthode, chemin et Bearer reçu. */
class FauxMain {
  file: [number, string][] = [];
  recues: [string, string, string][] = [];
  serveur: Server;

  constructor() {
    this.serveur = createServer((req, res) => {
      this.recues.push([req.method ?? "", req.url ?? "", String(req.headers.authorization ?? "")]);
      const [statut, corps] = this.file.shift() ?? [500, ""];
      res.writeHead(statut, { "content-type": "application/json" }).end(corps);
    });
  }

  async ecouter(): Promise<number> {
    await new Promise<void>((ok) => this.serveur.listen(0, "127.0.0.1", ok));
    return (this.serveur.address() as AddressInfo).port;
  }

  fermer(): Promise<void> {
    return new Promise((ok) => this.serveur.close(() => ok()));
  }
}

function vue(r: { statusCode: number; body: string; headers: Record<string, unknown> }): Vue {
  const json = String(r.headers["content-type"] ?? "").startsWith("application/json");
  return { statut: r.statusCode, corps: json ? JSON.parse(r.body) : r.body };
}

describe("routes de redémarrage (vecteurs du routeur admin Python)", () => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let main: FauxMain;
  let port: number;
  const env: Record<string, string | undefined> = {};
  const redemarrages: number[] = [];
  const cycle = new CycleDeVie(journalMuet);
  const evenements: Message[] = [];
  const systemEvents = new SystemEvents({ ecrireJournal: (l) => evenements.push({ type: "log", ...l }) });

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    expect(await comptesDeTest(t.base)).toEqual(V.ids);
    main = new FauxMain();
    port = await main.ecouter();
    cycle.brancherRedemarrage(() => redemarrages.push(Date.now()));
    app = await appTest({
      mode: "admin",
      familles: [
        creerFamilleAdminCycle({
          base: t.base,
          cycle,
          journal: journalMuet,
          systemEvents,
          jetonMain: () => jetonInterne(SECRET),
          env,
        }),
      ],
      gardes: gardesDeTest(t.base),
    });
  });

  afterAll(async () => {
    annulerRechargement();
    await app.close();
    await main.fermer();
    await t.fermer();
  });

  afterEach(() => annulerRechargement());

  it("gardes : anonyme 401, compte et modérateur 403 « Admin required »", async () => {
    for (const [qui, restart, cache] of V.sortie.gardes) {
      const entetes = qui ? { "x-uid": String(V.ids[qui]) } : {};
      const r1 = await app.inject({ method: "POST", url: "/api/admin/restart", headers: entetes });
      const r2 = await app.inject({ method: "POST", url: "/api/admin/cache/invalidate", headers: entetes });
      expect([vue(r1), vue(r2)], String(qui)).toEqual([restart, cache]);
    }
    expect(main.recues).toEqual([]);
  });

  it("/api/admin/restart : chaque réponse de main traduite comme en Python, jeton interne envoyé (E18)", async () => {
    const jDeTest = journalDeTest("admin");
    env["MAIN_INTERNAL_URL"] = `http://127.0.0.1:${port}//`;
    for (const [i, cas] of V.sortie.restart.entries()) {
      main.recues = [];
      if (cas.main === null) {
        await main.fermer();
        env["MAIN_INTERNAL_URL"] = `http://127.0.0.1:${port}`;
      } else {
        main.file = [cas.main];
      }
      const r = await app.inject({ method: "POST", url: "/api/admin/restart", headers: { "x-uid": "1" } });
      const v = vue(r);
      const corps = v.corps as Record<string, unknown>;
      if (corps && typeof corps === "object") {
        if (typeof corps["main_url"] === "string")
          corps["main_url"] = corps["main_url"].replace(String(port), "<port>");
        if ("error" in corps) corps["error"] = "<erreur>";
      }
      expect(v, `cas ${i} : ${JSON.stringify(cas.main)}`).toEqual(cas.reponse);
      expect(
        main.recues.map(([m, c]) => [m, c]),
        `cas ${i} : requêtes reçues`,
      ).toEqual(cas.recues);
      for (const [, , auth] of main.recues) expect(auth).toBe(`Bearer ${jetonInterne(SECRET)}`);
    }
    delete env["MAIN_INTERNAL_URL"];
    env["MAIN_PUBLIC_URL"] = "http://127.0.0.1:1/";
    const r = await app.inject({ method: "POST", url: "/api/admin/restart", headers: { "x-uid": "1" } });
    const corps = r.json() as Record<string, unknown>;
    expect({ statut: r.statusCode, ok: corps["ok"], cles: Object.keys(corps).sort() }).toEqual(
      V.sortie.restart_public,
    );
    expect(redemarrages).toEqual([]);
    // Journal de sécurité : redémarrage accepté ou échoué, avec le compte et l'IP.
    expect(jDeTest.derniere("admin.restart")).toMatchObject({ user_id: 1, details: { target: "main" } });
    expect(jDeTest.derniere("admin.restart").ip).not.toBeNull();
    expect(jDeTest.de("admin.restart.failed").length).toBeGreaterThan(0);
    jDeTest.fermer();
  });

  it("restart-self : boucle locale directe ET jeton interne ; le rechargement est planifié", async () => {
    const jeton = { authorization: `Bearer ${jetonInterne(SECRET)}` };
    for (const cas of V.sortie.restart_self) {
      const r = await app.inject({
        method: "POST",
        url: "/api/admin/internal/restart-self",
        remoteAddress: cas.hote === "testclient" ? "203.0.113.9" : cas.hote,
        headers: { ...(cas.entetes ?? {}), ...jeton },
      });
      const v = vue(r);
      const corps = v.corps as Record<string, unknown>;
      if (r.statusCode === 200) {
        expect([corps["pid"], corps["drain_max_s"]]).toEqual([process.pid, DELAI_ARRET_MS / 1000]);
        corps["pid"] = "<pid>";
        corps["drain_max_s"] = "<drain>";
      }
      expect(v, `${cas.hote} ${JSON.stringify(cas.entetes)}`).toEqual(cas.reponse);
      annulerRechargement();
    }
    const sansJeton = await app.inject({ method: "POST", url: "/api/admin/internal/restart-self" });
    expect([sansJeton.statusCode, sansJeton.json()]).toEqual([401, { detail: "jeton interne requis" }]);
    const mauvais = await app.inject({
      method: "POST",
      url: "/api/admin/internal/restart-self",
      headers: { authorization: "Bearer autre" },
    });
    expect(mauvais.statusCode).toBe(401);
  });

  it("cache/invalidate : bilan de llm/modeles et ligne de journal au nom de l'admin", async () => {
    evenements.length = 0;
    const r = await app.inject({
      method: "POST",
      url: "/api/admin/cache/invalidate",
      headers: { "x-uid": "1" },
    });
    expect([vue(r)]).toEqual(V.sortie.cache);
    expect(evenements).toEqual([
      {
        type: "log",
        level: "INFO",
        category: "app",
        message: "[CACHE] Invalidation globale demandée par admin",
        logger: "system_events",
      },
    ]);
  });
});

describe("cache/invalidate : panne de l'invalidation", () => {
  it("500 « Erreur invalidation cache : … » ; compte disparu → user_<id>", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await comptesDeTest(t.base);
    const notes: Message[] = [];
    let echec = true;
    const app = await appTest({
      mode: "admin",
      familles: [
        creerFamilleAdminCycle({
          base: t.base,
          cycle: new CycleDeVie(journalMuet),
          journal: journalMuet,
          systemEvents: new SystemEvents({ ecrireJournal: (l) => notes.push({ type: "log", ...l }) }),
          invaliderCaches: () => {
            if (echec) throw new Error("plus de cache");
            return { x: 1 };
          },
        }),
      ],
      gardes: {
        ...gardesDeTest(t.base),
        admin: (req) => {
          req.utilisateur = { id: 99, username: null };
        },
      },
    });
    try {
      const r = await app.inject({ method: "POST", url: "/api/admin/cache/invalidate" });
      expect([r.statusCode, r.json()]).toEqual([
        500,
        { detail: "Erreur invalidation cache : plus de cache" },
      ]);
      echec = false;
      const r2 = await app.inject({ method: "POST", url: "/api/admin/cache/invalidate" });
      expect(r2.json()).toEqual({ ok: true, cleared: { x: 1 } });
      expect(notes.map((n) => n["message"])).toEqual(["[CACHE] Invalidation globale demandée par user_99"]);
    } finally {
      await app.close();
      await t.fermer();
    }
  });
});

describe("rechargement par le cycle de vie", () => {
  afterEach(() => {
    annulerRechargement();
  });

  it("après le délai, un seul redémarrage demandé ; un second planning ne double pas", async () => {
    const cycle = new CycleDeVie(journalMuet);
    let n = 0;
    cycle.brancherRedemarrage(() => n++);
    planifierRechargement(cycle, journalMuet, 20);
    planifierRechargement(cycle, journalMuet, 20);
    expect(n).toBe(0);
    await attendreQue(() => n > 0);
    await attendre(40);
    expect(n).toBe(1);
    expect(cycle.demanderRedemarrage()).toBe(false);
    expect(n).toBe(1);
  });

  it("arrêt annoncé avant l'échéance : rien n'est demandé ; non branché : journalisé", async () => {
    const cycle = new CycleDeVie(journalMuet);
    let n = 0;
    cycle.brancherRedemarrage(() => n++);
    planifierRechargement(cycle, journalMuet, 20);
    cycle.annoncerArret();
    await attendre(60);
    expect(n).toBe(0);
    lignesJournal.length = 0;
    planifierRechargement(new CycleDeVie(journalMuet), journalMuet, 5);
    await attendreQue(() => lignesJournal.some((l) => l.includes("rechargement impossible")));
  });

  it("générations en cours : verrous « gen » du chat (count_held) ; drain = arrêt gracieux de main.ts", async () => {
    expect(await activeGenerations()).toBe(0);
    const jetons = [
      verrousChat.acquire("gen", 1, "a"),
      verrousChat.acquire("gen", 2, "b"),
      verrousChat.acquire("gen", 2, null),
    ];
    const autre = verrousChat.acquire("compress", 1, "a");
    try {
      expect(await activeGenerations()).toBe(3);
      lignesJournal.length = 0;
      planifierRechargement(new CycleDeVie(journalMuet), journalMuet, 10_000);
      await attendreQue(() =>
        lignesJournal.some((l) => l.includes("3 génération(s) en cours") && l.includes("300 s")),
      );
    } finally {
      for (const j of [...jetons, autre]) verrousChat.release(j);
    }
    expect(await activeGenerations()).toBe(0);
  });

  it("drain : l'arrêt attend la fin des générations du process (servi entre-temps), au plus le plafond", async () => {
    const cycle = new CycleDeVie(journalMuet);
    let n = 0;
    cycle.brancherRedemarrage(() => n++);
    const comptes = [2, 1, 0];
    const redemarragesVusParSonde: number[] = [];
    planifierRechargement(cycle, journalMuet, 5, activeGenerations, {
      locales: () => (redemarragesVusParSonde.push(n), Promise.resolve(comptes.shift() ?? 0)),
      pauseMs: 20,
    });
    await attendreQue(() => n > 0);
    expect([n, comptes.length, redemarragesVusParSonde]).toEqual([1, 0, [0, 0, 0]]);
    annulerRechargement();
    const c2 = new CycleDeVie(journalMuet);
    let m = 0;
    let sondes = 0;
    c2.brancherRedemarrage(() => m++);
    const debut = performance.now();
    planifierRechargement(c2, journalMuet, 5, activeGenerations, {
      locales: () => (sondes++, Promise.resolve(7)),
      drainMs: 40,
      pauseMs: 10,
    });
    await attendreQue(() => m > 0);
    expect(m).toBe(1);
    expect(sondes).toBeGreaterThan(1);
    expect(performance.now() - debut).toBeGreaterThanOrEqual(45);
    annulerRechargement();
  });

  it("générations de main lues par l'admin sur le canal interne : jeton, inconnues (null) si main est injoignable ou répond mal", async () => {
    const jetons = [verrousChat.acquire("gen", 1, "a"), verrousChat.acquire("gen", 1, "b")];
    const cycle = new CycleDeVie(journalMuet);
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    const famille = creerFamilleAdminCycle({
      base: t.base,
      cycle,
      journal: journalMuet,
      systemEvents: new SystemEvents(),
    });
    const main = await appTest({ mode: "main", familles: [famille], gardes: gardesDeTest(t.base) });
    const admin = await appTest({ mode: "admin", familles: [famille], gardes: gardesDeTest(t.base) });
    try {
      expect(admin.elpis.routes.some((r) => r.chemin === "/api/internal/generations")).toBe(false);
      await main.listen({ port: 0, host: "127.0.0.1" });
      const { port } = main.server.address() as AddressInfo;
      const url = `http://127.0.0.1:${port}/`;
      expect(await lireGenerationsMain({ url, jeton: () => jetonInterne(SECRET) })).toBe(2);
      expect(await lireGenerationsMain({ url, jeton: () => "faux" })).toBe(null);
      const direct = await main.inject({ method: "GET", url: "/api/internal/generations" });
      expect(direct.statusCode).toBe(401);
      for (const j of jetons) verrousChat.release(j);
      expect(await lireGenerationsMain({ url, jeton: () => jetonInterne(SECRET) })).toBe(0);
      await main.close();
      expect(await lireGenerationsMain({ url, jeton: () => jetonInterne(SECRET) })).toBe(null);
      const repondre = (corps: string): typeof fetch =>
        (() => Promise.resolve(new Response(corps, { status: 200 }))) as unknown as typeof fetch;
      for (const [corps, n] of [
        ['{"active_generations": 4}', 4],
        ['{"active_generations": 0}', 0],
        ["{}", null],
        ["[]", null],
        ["x", null],
        ['{"active_generations": -1}', null],
        ['{"active_generations": 1.5}', null],
      ] as const)
        expect(await lireGenerationsMain({ url, jeton: () => "j", fetch: repondre(corps) }), corps).toBe(n);
    } finally {
      await main.close();
      await admin.close();
      await t.fermer();
    }
  });

  it("restart-self rend les générations de la source injectée (l'admin : celles de main)", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    const app = await appTest({
      mode: "admin",
      familles: [
        creerFamilleAdminCycle({
          base: t.base,
          cycle: new CycleDeVie(journalMuet),
          journal: journalMuet,
          systemEvents: new SystemEvents(),
          generations: () => Promise.resolve(7),
        }),
      ],
      gardes: gardesDeTest(t.base),
    });
    try {
      const r = await app.inject({
        method: "POST",
        url: "/api/admin/internal/restart-self",
        headers: { authorization: `Bearer ${jetonInterne(SECRET)}` },
      });
      expect((r.json() as Record<string, unknown>)["active_generations"]).toBe(7);
    } finally {
      annulerRechargement();
      await app.close();
      await t.fermer();
    }
  });

  it("URL de main : interne, puis publique, puis la boucle locale ; `/` finaux retirés", () => {
    expect(urlMainRedemarrage({})).toBe("http://127.0.0.1:8001");
    expect(urlMainRedemarrage({ MAIN_INTERNAL_URL: "", MAIN_PUBLIC_URL: "https://x//" })).toBe("https://x");
    expect(urlMainRedemarrage({ MAIN_INTERNAL_URL: "http://a:1/", MAIN_PUBLIC_URL: "https://x" })).toBe(
      "http://a:1",
    );
    expect(urlMainInterneBrute({ MAIN_PUBLIC_URL: "https://x" })).toBe("http://127.0.0.1:8001");
  });

  it("redémarrer main puis soi : bannière partout, restart-self, rechargement planifié ; main absent → faux", async () => {
    const main = new FauxMain();
    const port = await main.ecouter();
    const avant = process.env["MAIN_INTERNAL_URL"];
    process.env["MAIN_INTERNAL_URL"] = `http://127.0.0.1:${port}`;
    try {
      const cycle = new CycleDeVie(journalMuet);
      const diffusions: Record<string, unknown>[] = [];
      const dep = {
        cycle,
        journal: journalMuet,
        diffuserPartout: (m: Record<string, unknown>) => {
          diffusions.push(m);
          return Promise.resolve(true);
        },
        jetonMain: () => "j",
      };
      main.file = [[200, "{}"]];
      expect(await redemarrerMainPuisSoi(dep, "Bascule", "database")).toBe(true);
      expect(main.recues).toEqual([["POST", "/api/admin/internal/restart-self", "Bearer j"]]);
      expect(diffusions).toEqual([{ type: "restart", message: "Bascule", started_at: expect.any(Number) }]);
      annulerRechargement();
      main.file = [[503, "non"]];
      expect(await redemarrerMainPuisSoi(dep, "Bascule", "database")).toBe(false);
      annulerRechargement();
      await main.fermer();
      lignesJournal.length = 0;
      expect(await redemarrerMainPuisSoi(dep, "Bascule", "database")).toBe(false);
      expect(lignesJournal.some((l) => l.includes("[database] redémarrage de main impossible"))).toBe(true);
    } finally {
      annulerRechargement();
      if (avant === undefined) delete process.env["MAIN_INTERNAL_URL"];
      else process.env["MAIN_INTERNAL_URL"] = avant;
    }
  });
});
