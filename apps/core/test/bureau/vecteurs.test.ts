// SPDX-License-Identifier: MIT
/** apps/core/test/bureau/vecteurs.test.ts — the Python vectors of `_detection_client`, `_desktop_session` and the pure helpers of the desktop waits, replayed (simulated transport). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { FlottantPy, pyJsonLoads } from "@elpis/common/legacy";

import {
  ambiguousQueryCandidates,
  assignStableIds,
  center,
  chatCompletionsUrl,
  coerceBox,
  corpsJsonRequests,
  countOk,
  detect,
  DETECT_MAX_WIDTH,
  ELEMENT_POLL_MS,
  elementCenter,
  ErreurRequests,
  expectCmp,
  expectQuery,
  extractDesktopFrame,
  extractJsonArray,
  extractTagItems,
  findArray,
  findListOfDicts,
  getActiveTarget,
  getScreenDims,
  hamHex,
  installerAncres,
  iouXyxy,
  isNum,
  labelOf,
  LLM_FORMATS,
  nativeSize,
  obsKey,
  pickBest,
  probeOk,
  PRESETS,
  PROMPT_FILES,
  promptText,
  readText,
  registerDesktopObservation,
  resolveElementImpl,
  scoreOf,
  setActiveTarget,
  setScreenDims,
  SETTLE_POLL_MS,
  SETTLE_QUIET_MS,
  SIG_SAME,
  sniffMime,
  STABLE_CEILING_MS,
  suivreRedirections,
  TEXT_POLL_MS,
  textCmp,
  toXyxyNative,
  validatePoint,
  valueMatches,
} from "../../src/bureau";
import type { ReponseHttp, RequeteHttp, RequetePost } from "../../src/bureau";
import { dimensionsImage } from "@elpis/images";
import type { Dict } from "@elpis/common";
import { decoder, lireVecteurs } from "../vecteurs-moteur";

type Attendu = { valeur?: unknown; erreur?: string };
type Reponse = {
  statut?: number;
  texte?: string;
  octets?: string;
  entetes?: Record<string, string>;
  exception?: string;
};
type Vue = {
  url: string;
  entetes: Record<string, string>;
  content_type?: string | null;
  corps?: string;
  timeout?: number;
};
type Scenario = {
  nom: string;
  image?: string;
  options: Dict;
  reponses: Reponse[];
  requetes: Vue[];
  sortie: Attendu;
  erreur: string;
  corps_approche?: boolean;
};
type V = {
  detection: Dict & { detections: Scenario[]; lectures: Scenario[]; images: Record<string, string> };
  session: Dict;
  waits: Dict;
};
const vecteurs = lireVecteurs<V>("bureau");
const det = vecteurs.detection;
const ses = vecteurs.session;
const waits = vecteurs.waits;

/** Valeurs du moteur comparables au JSON des vecteurs (flottants Python, entiers longs). */
function brut(v: unknown): unknown {
  if (v instanceof FlottantPy) return v.valeur;
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v)) return v.map(brut);
  if (typeof v === "object" && v !== null)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, brut(x)]));
  return v;
}

function liste<T>(cle: unknown): T[] {
  return cle as T[];
}

/** `{valeur}` ou `{erreur: classe}` : la classe Python est le `name` de l'erreur levée. */
function rejouer(f: () => unknown, attendu: Attendu, contexte: string): void {
  if (attendu.erreur !== undefined) {
    let levee: unknown = null;
    try {
      f();
    } catch (e) {
      levee = e;
    }
    expect((levee as Error | null)?.name, contexte).toBe(attendu.erreur);
    return;
  }
  expect(brut(f()), contexte).toEqual(decoder(attendu.valeur));
}

async function rejouerAsync(f: () => Promise<unknown>, attendu: Attendu, contexte: string): Promise<void> {
  if (attendu.erreur !== undefined) {
    await expect(f(), contexte).rejects.toMatchObject({ name: attendu.erreur });
    return;
  }
  expect(brut(await f()), contexte).toEqual(decoder(attendu.valeur));
}

const images = Object.fromEntries(Object.entries(det.images).map(([k, b]) => [k, Buffer.from(b, "base64")]));

/** Corps comparable au vecteur : frontière normalisée, images remplacées par `<IMAGE:nom>` ou `<IMAGE:LxH>`. */
function corpsNormalise(r: RequetePost): { corps: string; type: string } {
  const borne = /boundary=([0-9a-f]{32})$/.exec(r.typeContenu)?.[1];
  let octets = Buffer.from(r.corps);
  if (borne) octets = Buffer.from(octets.toString("latin1").replaceAll(borne, "<BORNE>"), "latin1");
  let texte = octets.toString("latin1");
  texte = texte.replace(/data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)/g, (_, mime: string, b64: string) => {
    const o = Buffer.from(b64, "base64");
    const nom = Object.entries(images).find(([, x]) => x.length > 0 && x.equals(o))?.[0];
    const dims = dimensionsImage(o);
    return `data:${mime};base64,<IMAGE:${nom ?? (dims ? `${dims[0]}x${dims[1]}` : "?")}>`;
  });
  for (const [nom, o] of Object.entries(images)) {
    if (o.length === 0) continue;
    texte = texte.split(o.toString("latin1")).join(`<IMAGE:${nom}>`);
  }
  return {
    corps: Buffer.from(texte, "latin1").toString("base64"),
    type: borne ? r.typeContenu.replace(borne, "<BORNE>") : r.typeContenu,
  };
}

/** Transport simulé : mêmes réponses que l'adaptateur Python, requêtes enregistrées. */
function fauxPoster(reponses: Reponse[], vues: RequetePost[]) {
  const file = [...reponses];
  return async (r: RequetePost) => {
    vues.push(r);
    const rep = (file.length > 1 ? file.shift() : file[0]) ?? {};
    if (rep.exception) throw new ErreurRequests(rep.exception, "simulé");
    const entetes = rep.entetes ?? { "Content-Type": "application/json" };
    const type = Object.entries(entetes).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? null;
    return {
      statut: rep.statut ?? 200,
      corps: rep.octets ? Buffer.from(rep.octets, "base64") : Buffer.from(rep.texte ?? "", "utf-8"),
      typeContenu: type,
    };
  };
}

function optionsDetection(o: Dict): Dict {
  const noms: Record<string, string> = {
    auth_header: "authHeader",
    auth_token: "authToken",
    response_map: "responseMap",
    native_w: "nativeW",
    native_h: "nativeH",
  };
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [noms[k] ?? k, v]));
}

function comparerRequetes(sc: Scenario, vues: RequetePost[]): void {
  const envoyees = sc.requetes.filter((v) => v.corps !== undefined);
  expect(vues.length, sc.nom).toBe(envoyees.length);
  envoyees.forEach((v, i) => {
    const r = vues[i];
    if (r === undefined) return;
    const n = corpsNormalise(r);
    expect(r.url, sc.nom).toBe(v.url);
    expect(n.type, sc.nom).toBe(v.content_type);
    expect(Buffer.from(n.corps, "base64").toString("latin1"), sc.nom).toBe(
      Buffer.from(v.corps ?? "", "base64").toString("latin1"),
    );
    expect(r.entetes, sc.nom).toEqual(v.entetes);
    expect(r.delai, sc.nom).toBe(v.timeout);
  });
}

describe("détection : fonctions pures", () => {
  it("boîtes, conversions en pixels natifs, libellés, scores", () => {
    for (const c of liste<Attendu & { entree: string }>(det["boites"]))
      rejouer(() => coerceBox(pyJsonLoads(c.entree)), c, c.entree);
    for (const c of liste<
      Attendu & { boite: unknown[]; format: string; coords: string; sent: number[]; natif: number[] }
    >(det["natifs"])) {
      const boite = c.boite.map((x) =>
        typeof x === "string" ? Number(x === "nan" ? NaN : x === "inf" ? Infinity : x) : (x as number),
      );
      const [sw = 0, sh = 0] = c.sent;
      const [nw = 0, nh = 0] = c.natif;
      rejouer(() => toXyxyNative(boite, c.format, c.coords, sw, sh, nw, nh), c, JSON.stringify(c));
    }
    for (const c of liste<Attendu & { item: string; cles: string[] }>(det["labels"]))
      rejouer(() => labelOf(pyJsonLoads(c.item), c.cles), c, c.item);
    for (const c of liste<Attendu & { item: string; cles: string[] }>(det["scores"]))
      rejouer(() => scoreOf(pyJsonLoads(c.item), c.cles), c, c.item);
    for (const c of liste<{ entree: string; valeur: boolean }>(det["nombres"]))
      expect(isNum(pyJsonLoads(c.entree)), c.entree).toBe(c.valeur);
  });

  it("listes et tableaux d'éléments, adresse chat, JSON et balises des LLM, IoU, MIME", () => {
    for (const c of liste<Attendu & { charge: string; cles: string[] }>(det["listes"]))
      rejouer(() => findListOfDicts(pyJsonLoads(c.charge), c.cles), c, c.charge);
    for (const c of liste<Attendu & { charge: string; cles: string[] }>(det["tableaux"]))
      rejouer(() => findArray(pyJsonLoads(c.charge), c.cles), c, c.charge);
    for (const c of liste<{ entree: string | null; valeur: string }>(det["urls_chat"]))
      expect(chatCompletionsUrl(c.entree), String(c.entree)).toBe(c.valeur);
    for (const c of liste<Attendu & { texte: unknown }>(det["json"]))
      rejouer(() => extractJsonArray(c.texte), c, String(c.texte));
    for (const c of liste<Attendu & { texte: unknown }>(det["tags"]))
      rejouer(() => extractTagItems(c.texte), c, String(c.texte));
    for (const c of liste<{ a: number[]; b: number[]; valeur: number }>(det["ious"]))
      expect(iouXyxy(c.a, c.b)).toBe(c.valeur);
    for (const c of liste<{ octets: string; mime: string }>(det["mimes"]))
      expect(sniffMime(Buffer.from(c.octets, "base64"))).toBe(c.mime);
  });

  it("préréglages, formats LLM, largeur envoyée, prompts embarqués et éditables", () => {
    expect(brut(PRESETS)).toEqual(det["presets"]);
    expect([...LLM_FORMATS].sort()).toEqual(det["formats_llm"]);
    expect(DETECT_MAX_WIDTH).toBe(det["largeur_max"]);
    expect(PROMPT_FILES).toEqual(det["replis"]);
    for (const [cat, texte] of Object.entries(det["prompts"] as Record<string, string>))
      expect(promptText(cat), cat).toBe(texte);
  });

  it("taille native lue sur l'en-tête (GIF : non lu, écart assumé)", () => {
    for (const c of liste<{ image: string; valeur: number[] }>(det["tailles"])) {
      const img = images[c.image] ?? Buffer.alloc(0);
      expect(nativeSize(img), c.image).toEqual(c.image === "gif" ? [0, 0] : c.valeur);
    }
  });
});

describe("détection : requêtes envoyées et réponses lues comme requests", () => {
  it(`${det.detections.length} scénarios detect()`, async () => {
    for (const sc of det.detections) {
      const vues: RequetePost[] = [];
      const options = { ...optionsDetection(sc.options), poster: fauxPoster(sc.reponses, vues) };
      const img = images[sc.image ?? "1280"] ?? Buffer.alloc(0);
      let erreur = "";
      await rejouerAsync(
        async () => {
          const r = await detect(img, options as never);
          erreur = r.erreur;
          return r.elements;
        },
        sc.sortie,
        sc.nom,
      );
      if (sc.sortie.erreur === undefined) expect(erreur, sc.nom).toBe(sc.erreur);
      comparerRequetes(sc, vues);
    }
  });

  it(`${det.lectures.length} scénarios read_text()`, async () => {
    for (const sc of det.lectures) {
      const vues: RequetePost[] = [];
      const options = { ...optionsDetection(sc.options), poster: fauxPoster(sc.reponses, vues) };
      let erreur = "";
      await rejouerAsync(
        async () => {
          const r = await readText(images["1280"] ?? Buffer.alloc(0), options as never);
          erreur = r.erreur;
          return r.texte;
        },
        sc.sortie,
        sc.nom,
      );
      if (sc.sortie.erreur === undefined) expect(erreur, sc.nom).toBe(sc.erreur);
      comparerRequetes(sc, vues);
    }
  });
});

type JournalAncres = unknown[][];

function ancres(epingle: (scope: string, q: string) => unknown, journal: JournalAncres): void {
  installerAncres({
    lookupActionAnchor: async (scope, q) => {
      journal.push(["lookup", scope, q]);
      return epingle(scope, q) as never;
    },
    recordActionAnchor: async (scope, q, aid, o) => {
      journal.push(["record", scope, q, aid, o.role, brut(o.center)]);
    },
  });
}

describe("détection : redirections de requests.post (Session.resolve_redirects)", () => {
  type Saut = { statut: number; location?: string };
  type CasRedirection = { nom: string; url?: string; entetes?: Record<string, string> };

  it("méthode, adresse, corps et en-têtes de chaque envoi ; même issue (statut ou exception)", async () => {
    const cas = liste<CasRedirection & { reponses: Saut[]; envois: Dict[]; issue: Attendu }>(
      det["redirections"],
    );
    expect(cas.length).toBeGreaterThanOrEqual(40);
    for (const sc of cas) {
      const envois: Dict[] = [];
      const file = [...sc.reponses];
      const envoi = async (q: RequeteHttp): Promise<ReponseHttp> => {
        envois.push({
          methode: q.methode,
          url: q.url,
          corps: q.corps === null ? null : Buffer.from(q.corps).toString("utf-8"),
          entetes: { ...q.entetes },
        });
        const r = (file.length > 1 ? file.shift() : file[0]) ?? { statut: 200 };
        return { statut: r.statut, corps: Buffer.alloc(0), typeContenu: null, location: r.location ?? null };
      };
      const requete: RequetePost = {
        url: sc.url ?? "http://det.test:8000/detect",
        corps: corpsJsonRequests({ image: "x" }),
        typeContenu: "application/json",
        entetes: sc.entetes ?? { Authorization: "Bearer jeton" },
        delai: 5,
      };
      let issue: Attendu;
      try {
        issue = { valeur: (await suivreRedirections(envoi, requete)).statut };
      } catch (e) {
        const nom = (e as Error).name;
        issue = { erreur: nom === "RangeError" ? "ValueError" : nom };
      }
      expect(issue, sc.nom).toEqual(sc.issue);
      expect(envois, sc.nom).toEqual(sc.envois);
    }
  });
});

describe("session bureau", () => {
  it("points d'action bornés, centres, départage des candidats, clés", () => {
    for (const c of liste<Attendu & { point: string; dims: number[] | null }>(ses["points"]))
      rejouer(
        () => validatePoint(pyJsonLoads(c.point), c.dims ? [c.dims[0] ?? 0, c.dims[1] ?? 0] : null),
        c,
        c.point,
      );
    for (const c of liste<Attendu & { element: string }>(ses["centres"]))
      rejouer(() => elementCenter(pyJsonLoads(c.element)), c, c.element);
    for (const c of liste<Attendu & { candidats: string; options: Dict }>(ses["candidats"])) {
      const near = c.options["near"] as number[] | undefined;
      rejouer(
        () =>
          pickBest(pyJsonLoads(c.candidats) as unknown[], {
            near: near ? [near[0] ?? 0, near[1] ?? 0] : null,
            role: c.options["role"],
            query: c.options["query"],
          }),
        c,
        c.candidats,
      );
    }
    expect(["u", "", null, "é"].map((u, i) => obsKey(u, ["t", "", null, "vm 1"][i]))).toEqual(ses["cles"]);
  });

  it("ids stables d'une observation à l'autre", () => {
    liste<{ entree: string; ids: unknown[] }[]>(ses["sequences"]).forEach((seq, i) => {
      for (const etape of seq) {
        const els = pyJsonLoads(etape.entree) as Dict[];
        assignStableIds("vec", `vec-ids-${i}`, els);
        registerDesktopObservation("vec", `vec-ids-${i}`, els);
        expect(
          els.map((e) => brut(e["id"] ?? null)),
          etape.entree,
        ).toEqual(etape.ids);
      }
    });
  });

  it("résolution (ancres épinglées et apprises) et requêtes ambiguës", async () => {
    let i = 0;
    for (const c of liste<{
      elements: string;
      options: Dict;
      epingle: unknown;
      sortie: Attendu;
      sortie_bis: Attendu;
      ancres: unknown[][];
    }>(ses["resolutions"])) {
      const cible = `vec-res-${i++}`;
      registerDesktopObservation(
        "vec",
        cible,
        assignStableIds("vec", cible, pyJsonLoads(c.elements) as unknown[]),
      );
      const journal: JournalAncres = [];
      ancres(() => (c.epingle ? { auto_id: c.epingle, role: "", center: null } : null), journal);
      const near = c.options["near"] as number[] | undefined;
      const criteres = { ...c.options, near: near ? ([near[0] ?? 0, near[1] ?? 0] as const) : undefined };
      await rejouerAsync(() => resolveElementImpl("vec", cible, criteres), c.sortie, c.elements);
      await rejouerAsync(() => resolveElementImpl("vec", cible, criteres), c.sortie_bis, c.elements);
      expect(journal, c.elements).toEqual(c.ancres);
    }
    i = 0;
    for (const c of liste<
      Attendu & { elements: string; requete: unknown; epingle: unknown; ancres: unknown[][] }
    >(ses["ambigus"])) {
      const cible = `vec-amb-${i++}`;
      registerDesktopObservation(
        "vec",
        cible,
        assignStableIds("vec", cible, pyJsonLoads(c.elements) as unknown[]),
      );
      const journal: JournalAncres = [];
      ancres(() => (c.epingle ? { auto_id: c.epingle } : null), journal);
      await rejouerAsync(() => ambiguousQueryCandidates("vec", cible, c.requete), c, c.elements);
      expect(journal, c.elements).toEqual(c.ancres);
    }
    installerAncres(null);
  });

  it("trames d'un résultat desktop_* et dimensions d'écran", () => {
    for (const c of liste<Attendu & { outil: unknown; args: unknown; resultat: unknown }>(ses["trames"]))
      rejouer(
        () => extractDesktopFrame(c.outil, c.args, c.resultat, 1_700_000_000.123),
        c,
        String(c.resultat),
      );
    let i = 0;
    for (const c of liste<Attendu & { w: unknown; h: unknown; lu: unknown }>(ses["dimensions"])) {
      const cible = `vec-dims-${i++}`;
      rejouer(() => setScreenDims("vec", cible, c.w, c.h) ?? null, c, JSON.stringify(c));
      expect(getScreenDims("vec", cible), JSON.stringify(c)).toEqual(c.lu);
    }
  });

  it("cible active par compte : même fichier JSON que Python", async () => {
    const dossier = mkdtempSync(join(tmpdir(), "elpis-actif-"));
    onTestFinished(() => rmSync(dossier, { recursive: true, force: true }));
    const chemin = join(dossier, "sous", "desktop_active.json");
    const avant = process.env["DESKTOP_ACTIVE_PATH"];
    process.env["DESKTOP_ACTIVE_PATH"] = chemin;
    try {
      for (const c of liste<Dict>(ses["cibles_actives"])) {
        if ("utilisateur" in c) {
          await setActiveTarget(c["utilisateur"] as string, c["cible"] as string);
          expect(readFileSync(chemin, "utf-8"), JSON.stringify(c)).toBe(c["fichier"]);
          expect(await getActiveTarget(c["utilisateur"] as string)).toBe(c["lue"]);
          continue;
        }
        writeFileSync(chemin, c["contenu"] as string, "utf-8");
        expect(await getActiveTarget("alice"), String(c["contenu"])).toBe(c["lue"]);
        await rejouerAsync(
          async () => (await setActiveTarget("carol", "vm9")) ?? null,
          c["ecriture"] as Attendu,
          String(c["contenu"]),
        );
        expect(readFileSync(chemin, "utf-8"), String(c["contenu"])).toBe(c["apres"]);
      }
    } finally {
      if (avant === undefined) delete process.env["DESKTOP_ACTIVE_PATH"];
      else process.env["DESKTOP_ACTIVE_PATH"] = avant;
    }
  });
});

describe("waits: pure helpers", () => {
  it("text comparisons, modes, values, counts, expectation queries", async () => {
    for (const c of liste<Attendu & { h: unknown; n: unknown; cmp: unknown }>(waits["comparaisons"]))
      await rejouerAsync(() => textCmp(c.h, c.n, c.cmp), c, JSON.stringify(c));
    for (const c of liste<{ attente: string; valeur: string }>(waits["modes"]))
      expect(expectCmp(pyJsonLoads(c.attente)), c.attente).toBe(c.valeur);
    for (const c of liste<{ v: unknown; n: unknown; cmp: unknown; valeur: boolean }>(waits["valeurs"]))
      expect(await valueMatches(c.v, c.n, c.cmp), JSON.stringify(c)).toBe(c.valeur);
    for (const c of liste<{ cnt: number; op: unknown; n: number; valeur: boolean }>(waits["comptes"]))
      expect(countOk(c.cnt, c.op, c.n), JSON.stringify(c)).toBe(c.valeur);
    for (const c of liste<{ attente: string; valeur: string }>(waits["requetes"]))
      expect(expectQuery(pyJsonLoads(c.attente)), c.attente).toBe(c.valeur);
  });

  it("centers, probes, Hamming distances, constants", () => {
    for (const c of liste<Attendu & { element: string }>(waits["centres"]))
      rejouer(() => center(pyJsonLoads(c.element)), c, c.element);
    for (const c of liste<{ obs: string; valeur: boolean }>(waits["sondes"]))
      expect(probeOk(pyJsonLoads(c.obs)), c.obs).toBe(c.valeur);
    for (const c of liste<{ a: unknown; b: unknown; valeur: number }>(waits["hamming"]))
      expect(hamHex(c.a, c.b), JSON.stringify(c)).toBe(c.valeur);
    expect({
      stable: STABLE_CEILING_MS,
      calme: SETTLE_QUIET_MS,
      sondage: SETTLE_POLL_MS,
      element: ELEMENT_POLL_MS,
      texte: TEXT_POLL_MS,
      identique: SIG_SAME,
    }).toEqual(waits["constantes"]);
  });
});
