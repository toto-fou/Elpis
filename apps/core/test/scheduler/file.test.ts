// SPDX-License-Identifier: MIT
/** apps/core/test/scheduler/file.test.ts — `LLMQueue`: the classic scenarios of v9 §7 bis and the behaviours of the pytest tests. */
import { getEventListeners } from "node:events";
import { describe, expect, it } from "vitest";

import { GRACE_S, LLMQueueAborted, LOW_WAIT_CAP_S } from "../../src/llm/scheduler/file";
import type { LLMQueue, Politique, Priorite } from "../../src/llm/scheduler/file";
import { fileDeTest, suivre, vider } from "./aides";
import type { HorlogeLogique } from "./aides";

const prendre = (q: LLMQueue, model: string, extra: Partial<Parameters<LLMQueue["acquire"]>[0]> = {}) =>
  q.acquire({ server: "A", model, ...extra });
type Tour = [nom: string, arrivee: number, model: string, priority: Priorite, duree: number];
/** Tours qui tiennent le serveur A le temps de leur durée ; rend les admissions « instant nom ». */
async function chronologie({ h, q }: { h: HorlogeLogique; q: LLMQueue }, tours: Tour[]): Promise<string[]> {
  const ordre: string[] = [];
  const tenir = async ([nom, , model, priority, duree]: Tour): Promise<void> => {
    const slot = await prendre(q, model, { priority });
    ordre.push(`${h.t} ${nom}`);
    await h.attendre(duree);
    slot.release();
  };
  const fins: Promise<void>[] = [];
  for (const tour of tours) h.planifier(tour[1], () => fins.push(tenir(tour)));
  await h.avancer();
  await Promise.all(fins);
  return ordre;
}

describe("1. saturation des créneaux", () => {
  it("au-delà du plafond, la demande attend chez nous et passe au premier créneau rendu", async () => {
    const { q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 2 } });
    const [a, b] = [await prendre(q, "m"), await prendre(q, "m")];
    const c = suivre(prendre(q, "m"));
    await vider();
    expect(c.etat).toBe("attente");
    a.release();
    await vider();
    expect(c.etat).toBe("tenue");
    b.release();
    c.valeur?.release();
    expect(q.stats("A").active_models).toEqual([]);
  });

  it("un process seul prend tous les créneaux libres ; le cinquième attend", async () => {
    const { q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 4 } });
    const tenus = await Promise.all([1, 2, 3, 4].map(() => prendre(q, "m")));
    const cinquieme = suivre(prendre(q, "m"));
    await vider();
    expect(cinquieme.etat).toBe("attente");
    tenus[0]?.release();
    await vider();
    expect(cinquieme.etat).toBe("tenue");
  });

  it("release is idempotent: a second release frees no other slot", async () => {
    const { q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 2 } });
    const slot = await prendre(q, "m");
    await prendre(q, "m");
    slot.release();
    slot.release();
    expect(q.stats("A").active_models[0]?.holders).toBe(1);
    const [next, after] = [suivre(prendre(q, "m")), suivre(prendre(q, "m"))];
    await vider();
    expect([next.etat, after.etat]).toEqual(["tenue", "attente"]);
  });
});

describe("2. high devant low, sans préemption", () => {
  it("à créneau rendu, un high arrivé après un low passe le premier", async () => {
    const { q } = fileDeTest();
    const tenu = await prendre(q, "m");
    const ordre: string[] = [];
    const low = prendre(q, "m", { priority: "low" }).then((s) => (ordre.push("low"), s));
    const high = prendre(q, "m", { priority: "high" }).then((s) => (ordre.push("high"), s));
    tenu.release();
    await vider();
    expect(ordre).toEqual(["high"]);
    (await high).release();
    await vider();
    expect(ordre).toEqual(["high", "low"]);
    (await low).release();
  });

  it("un low en cours n'est jamais interrompu : le high attend sa fin", async () => {
    const { q } = fileDeTest();
    const low = await prendre(q, "m", { priority: "low" });
    const high = suivre(prendre(q, "m"));
    await vider();
    expect(high.etat).toBe("attente");
    low.release();
    await vider();
    expect(high.etat).toBe("tenue");
  });

  it("un high qui attend un autre modèle retient les low au portail, sauf ceux du modèle tenu", async () => {
    const { q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 2 } });
    const h0 = await prendre(q, "m1", { priority: "low" });
    const h2 = suivre(prendre(q, "m2"));
    const autre = suivre(prendre(q, "m3", { priority: "low" }));
    const memeModele = suivre(prendre(q, "m1", { priority: "low" }));
    await vider();
    expect([h2.etat, autre.etat, memeModele.etat]).toEqual(["attente", "attente", "tenue"]);
    h0.release();
    memeModele.valeur?.release();
    await vider();
    expect([h2.etat, autre.etat]).toEqual(["tenue", "attente"]);
  });

  it("un low retenu par des high inscrits ne rejoint pas son modèle tant qu'un high attend, même inscrit avant eux", async () => {
    const apres: Tour[] = [
      ["X", 0, "m2", "high", 10],
      ["H1", 1, "m1", "high", 1],
      ["H2", 2, "m3", "high", 1],
    ];
    expect(await chronologie(fileDeTest(), [...apres, ["L", 3, "m1", "low", 1]])).toEqual([
      "0 X",
      "10 H1",
      "11 H2",
      "20 L",
    ]);
    const avant: Tour[] = [
      ["X", 0, "m2", "low", 10],
      ["L", 1, "m1", "low", 1],
      ["H1", 2, "m1", "high", 1],
    ];
    expect(await chronologie(fileDeTest(), [...avant, ["H2", 3, "m3", "high", 1]])).toEqual([
      "0 X",
      "10 H1",
      "11 H2",
      "20 L",
    ]);
  });

  it("le plafond d'un low inscrit part du blocage vu à une libération, pas de l'arrivée des high", async () => {
    const tours: Tour[] = [
      ["X", 0, "m1", "low", 20],
      ["L", 1, "m2", "low", 1],
      ["H", 5, "m3", "high", 25],
    ];
    expect(await chronologie(fileDeTest(), tours)).toEqual(["0 X", "20 H", "50 L"]);
    const second: Tour = ["H2", 8, "m3", "high", 1];
    expect(await chronologie(fileDeTest(), [...tours, second])).toEqual(["0 X", "20 H", "45 H2", "50 L"]);
  });
});

describe("3. famine évitée", () => {
  it("créneaux : un low devant un flux continu de high passe dès qu'il attend depuis plus de 30 s", async () => {
    const { h, q } = fileDeTest();
    const admis: Record<string, number> = {};
    const lancees: Promise<void>[] = [];
    const tour = async (nom: string, priorite: "high" | "low"): Promise<void> => {
      const slot = await prendre(q, "m", { priority: priorite });
      admis[nom] = h.t;
      await h.attendre(2);
      slot.release();
    };
    for (let k = 0; k < 70; k += 1) h.planifier(k, () => lancees.push(tour(`H${k}`, "high")));
    h.planifier(0.5, () => lancees.push(tour("L", "low")));
    await h.avancer();
    await Promise.all(lancees);
    expect(admis["L"]).toBe(32);
    expect(Object.entries(admis).filter(([n, t]) => n !== "L" && t < 32)).toHaveLength(16);
    expect(LOW_WAIT_CAP_S).toBe(30);
  });

  it("portail : attendre la fin des flux d'un autre modèle ne compte pas, le plafond part du premier blocage", async () => {
    const { h, q } = fileDeTest();
    const long = await prendre(q, "m1");
    const routine = suivre(prendre(q, "m2", { priority: "low" }));
    await h.avancer(100);
    long.release();
    await vider();
    expect(routine.etat).toBe("attente");
    await h.avancer(101);
    const chat = await prendre(q, "m1");
    expect(routine.etat).toBe("attente");
    await h.avancer(130);
    chat.release();
    await vider();
    expect(routine.etat).toBe("tenue");
  });

  it("portail : au plafond, le low passe sans attendre la fin d'une grâce réarmée juste avant", async () => {
    const { h, q } = fileDeTest();
    const h1 = await prendre(q, "m1");
    const routine = suivre(prendre(q, "m2", { priority: "low" }));
    await h.avancer(4);
    h1.release();
    await h.avancer(5);
    const h2 = await prendre(q, "m1");
    await h.avancer(33.5);
    h2.release();
    await h.avancer(33.9);
    expect(routine.etat).toBe("attente");
    await h.avancer(34);
    expect(routine.etat).toBe("tenue");
  });

  it("portail : au plafond, le low repasse derrière les high déjà en attente, devant ceux arrivés après", async () => {
    const { h, q } = fileDeTest();
    const ordre: string[] = [];
    const tenir = async (nom: string, model: string, priority: "high" | "low") => {
      const slot = await prendre(q, model, { priority });
      ordre.push(`${h.t} ${nom}`);
      await h.attendre(5);
      slot.release();
    };
    const long = await prendre(q, "m1", { priority: "low" });
    const tours = [tenir("H1", "m2", "high")];
    h.t = 1;
    tours.push(tenir("L", "m3", "low"));
    h.t = 2;
    tours.push(tenir("H2", "m4", "high"));
    await h.avancer(35);
    tours.push(tenir("H3", "m5", "high"));
    await h.avancer(40);
    long.release();
    await h.avancer();
    await Promise.all(tours);
    expect(ordre).toEqual(["40 H1", "45 H2", "50 L", "55 H3"]);
  });

  it("portail : plafond exact entre deux réveils (premier blocage à 4,6 s, passage à 34,6 s)", async () => {
    const { h, q } = fileDeTest();
    const admissions: Record<string, number> = {};
    const tours: Promise<void>[] = [];
    const demande = (nom: string, arrivee: number, model: string, priority: "high" | "low", duree: number) =>
      h.planifier(arrivee, () => {
        const tour = async (): Promise<void> => {
          const slot = await prendre(q, model, { priority });
          admissions[nom] = h.t;
          await h.attendre(duree);
          slot.release();
        };
        tours.push(tour());
      });
    for (let k = 0; k < 7; k += 1) demande(`H${k}`, 5 * k, "m1", "high", 4);
    demande("H7", 40, "m1", "high", 4);
    demande("L1", 4.6, "m2", "low", 5);
    await h.avancer();
    await Promise.all(tours);
    expect(admissions["L1"]).toBeCloseTo(34.6, 9);
    expect(admissions["H7"]).toBe(40);
  });

  it("portail : au plafond, le low attend toujours la fin des flux de l'autre modèle", async () => {
    const { h, q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 2 } });
    (await prendre(q, "m1")).release();
    const routine = suivre(prendre(q, "m2", { priority: "low" }));
    const chat = await prendre(q, "m1");
    await h.avancer(40);
    expect(routine.etat).toBe("attente");
    chat.release();
    await vider();
    expect(routine.etat).toBe("tenue");
  });
});

describe("fenêtre de grâce (8 s après le tour d'un high)", () => {
  it("un low ne change pas de modèle pendant la grâce ; il passe à son expiration", async () => {
    const { h, q } = fileDeTest();
    (await prendre(q, "m1")).release();
    const routine = suivre(prendre(q, "m2", { priority: "low" }));
    await h.avancer(GRACE_S - 0.1);
    expect(routine.etat).toBe("attente");
    await h.avancer(GRACE_S);
    expect(routine.etat).toBe("tenue");
  });

  it("le modèle en grâce reste ouvert aux low ; un high n'attend jamais la grâce", async () => {
    const { q } = fileDeTest();
    (await prendre(q, "m1")).release();
    (await prendre(q, "m1", { priority: "low" })).release();
    const high = suivre(prendre(q, "m2"));
    await vider();
    expect(high.etat).toBe("tenue");
  });

  it("seul le dernier à rendre le modèle compte : un high suivi d'un low n'ouvre pas de grâce", async () => {
    const { q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 2 } });
    const high = await prendre(q, "m1");
    const low = await prendre(q, "m1", { priority: "low" });
    high.release();
    low.release();
    const routine = suivre(prendre(q, "m2", { priority: "low" }));
    await vider();
    expect(routine.etat).toBe("tenue");
  });

  it("toute prise de modèle efface la grâce (deux modèles à la fois)", async () => {
    const { q } = fileDeTest({ A: { maxModels: 2, maxConcurrency: 1 } });
    (await prendre(q, "m1")).release();
    const routine = suivre(prendre(q, "m3", { priority: "low" }));
    await vider();
    expect(routine.etat).toBe("attente");
    await prendre(q, "m2");
    await vider();
    expect(routine.etat).toBe("tenue");
  });

  it("une grâce effacée en cours de passage profite aussitôt aux low retenus avant", async () => {
    const { h, q } = fileDeTest({ A: { maxModels: 2, maxConcurrency: 1 } });
    (await prendre(q, "m1")).release();
    h.t = 2;
    const l1 = suivre(prendre(q, "m2", { priority: "low" }));
    await vider();
    h.t = 3;
    await prendre(q, "m1", { priority: "low" });
    await vider();
    expect(l1.etat).toBe("tenue");
  });
});

describe("4. changement de modèle", () => {
  it("le modèle tenu accueille ses demandes, qui attendent leur créneau ; le changement attend tous les flux", async () => {
    const { q } = fileDeTest();
    const ordre: string[] = [];
    const h1 = await prendre(q, "m1");
    const h2 = prendre(q, "m2").then((s) => (ordre.push("H2 m2"), s));
    const h3 = prendre(q, "m1").then((s) => (ordre.push("H3 m1"), s));
    await vider();
    h1.release();
    await vider();
    expect(ordre).toEqual(["H3 m1"]);
    (await h3).release();
    await vider();
    expect(ordre).toEqual(["H3 m1", "H2 m2"]);
    (await h2).release();
  });

  it("deux créneaux : la demande du modèle tenu passe en parallèle, le changement attend", async () => {
    const { q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 2 } });
    const h1 = await prendre(q, "m1");
    const w = suivre(prendre(q, "m2"));
    const h3 = await prendre(q, "m1");
    await vider();
    expect(w.etat).toBe("attente");
    h1.release();
    await vider();
    expect(w.etat).toBe("attente");
    h3.release();
    await vider();
    expect(w.etat).toBe("tenue");
    const h4 = suivre(prendre(q, "m1"));
    await vider();
    expect(h4.etat).toBe("attente");
  });
});

describe("7. annulation pendant l'attente", () => {
  it("la demande sort de la file sans prendre de créneau, ni écouteur ; la suivante est servie", async () => {
    const { q } = fileDeTest();
    const tenu = await prendre(q, "m");
    const stop = new AbortController();
    const abandonnee = suivre(prendre(q, "m", { signal: stop.signal }));
    const suivante = suivre(prendre(q, "m"));
    await vider();
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(1);
    expect(q.stats("A").active_models[0]?.holders).toBe(3);
    stop.abort(new Error("Stop"));
    await vider();
    expect(abandonnee.etat).toBe("rejetee");
    expect(abandonnee.erreur).toBeInstanceOf(LLMQueueAborted);
    expect((abandonnee.erreur as Error).cause).toEqual(new Error("Stop"));
    expect(q.stats("A").active_models[0]?.holders).toBe(2);
    tenu.release();
    await vider();
    expect(suivante.etat).toBe("tenue");
  });

  it("the abort listener is removed at admission and at release", async () => {
    const { q } = fileDeTest();
    const held = await prendre(q, "m");
    const stop = new AbortController();
    const waiting = suivre(prendre(q, "m", { signal: stop.signal }));
    await vider();
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(1);
    held.release();
    await vider();
    expect([waiting.etat, getEventListeners(stop.signal, "abort").length]).toEqual(["tenue", 0]);
    waiting.valeur?.release();
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
  });

  it("un abandon relance le passage : la minuterie du low abandonné est désarmée", async () => {
    const { h, q } = fileDeTest();
    (await prendre(q, "m1")).release();
    const stop = new AbortController();
    const routine = suivre(prendre(q, "m2", { priority: "low", signal: stop.signal }));
    await vider();
    expect(h.armees).toBe(1);
    stop.abort();
    await vider();
    expect([routine.etat, h.armees]).toEqual(["rejetee", 0]);
  });

  it("a signal already raised is refused without waiting", async () => {
    const { q } = fileDeTest();
    await expect(prendre(q, "m", { signal: AbortSignal.abort() })).rejects.toBeInstanceOf(LLMQueueAborted);
    expect(q.stats("A").active_models).toEqual([]);
  });
});

describe("8. politique changée à chaud", () => {
  it("un plafond relevé sert aussitôt les demandes en file, dans leur ordre", async () => {
    const { q } = fileDeTest();
    await prendre(q, "m");
    const ordre: string[] = [];
    const attentes = ["b", "c", "d"].map((n) => prendre(q, "m").then((s) => (ordre.push(n), s)));
    await vider();
    q.setPolicy("A", { maxModels: 1, maxConcurrency: 3 });
    await vider();
    expect(ordre).toEqual(["b", "c"]);
    (await attentes[0])?.release();
    await vider();
    expect(ordre).toEqual(["b", "c", "d"]);
  });

  it("un plafond abaissé laisse finir les flux en cours ; les suivants le respectent", async () => {
    const { q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 3 } });
    const tenus = await Promise.all([1, 2, 3].map(() => prendre(q, "m")));
    q.setPolicy("A", { maxModels: 1, maxConcurrency: 1 });
    const suivante = suivre(prendre(q, "m"));
    tenus[0]?.release();
    tenus[1]?.release();
    await vider();
    expect(suivante.etat).toBe("attente");
    tenus[2]?.release();
    await vider();
    expect(suivante.etat).toBe("tenue");
  });

  it("max_models relevé : un second modèle tourne à côté du premier ; valeurs invalides ramenées à 1", async () => {
    const { q } = fileDeTest();
    await prendre(q, "m1");
    const m2 = suivre(prendre(q, "m2"));
    await vider();
    expect(m2.etat).toBe("attente");
    q.setPolicy("A", { maxModels: 2, maxConcurrency: Number.NaN });
    await vider();
    expect(m2.etat).toBe("tenue");
    const m3 = suivre(prendre(q, "m3"));
    await vider();
    expect(m3.etat).toBe("attente");
  });

  it("la source de la politique est relue toutes les 5 s, sans appel à setPolicy", async () => {
    const politiques: Record<string, Politique> = { A: { maxModels: 1, maxConcurrency: 1 } };
    const { h, q } = fileDeTest(politiques);
    await prendre(q, "m");
    const deuxieme = suivre(prendre(q, "m"));
    politiques["A"] = { maxModels: 1, maxConcurrency: 2 };
    h.t = 4.9;
    void prendre(q, "m");
    await vider();
    expect(deuxieme.etat).toBe("attente");
    h.t = 5;
    void prendre(q, "m");
    await vider();
    expect(deuxieme.etat).toBe("tenue");
  });
});

describe("9. deux serveurs indépendants", () => {
  it("saturation and model change stay per server", async () => {
    const { q } = fileDeTest();
    await prendre(q, "m1");
    const onA = suivre(prendre(q, "m2"));
    const onB = suivre(q.acquire({ server: "B", model: "m2" }));
    await vider();
    expect([onA.etat, onB.etat]).toEqual(["attente", "tenue"]);
    onB.valeur?.release();
  });
});

describe("stats", () => {
  it("stats : les clés de get_stats() (niveau 2) ; une demande qui attend un autre modèle au niveau 1 n'y figure pas", async () => {
    const { q } = fileDeTest({ A: { maxModels: 1, maxConcurrency: 2 } });
    await prendre(q, "m");
    await prendre(q, "m");
    void prendre(q, "m");
    void prendre(q, "m2", { priority: "low" });
    await vider();
    expect(q.stats("A")).toEqual({
      max_models: 1,
      max_conversations_per_model_config_fallback: 2,
      active_models: [{ model: "m", holders: 3, sem_locked: true, effective_max_convs: 2, shared_busy: 2 }],
      slot_waiters: [],
    });
  });
});
