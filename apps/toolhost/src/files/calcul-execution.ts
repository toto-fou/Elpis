// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/calcul-execution.ts — remplacements, texte des .docx et motifs des outils calculés dans un thread propre à chaque requête (calcul-fil.ts), tué à l'échéance sans toucher aux autres ; sur place si le thread ne peut pas démarrer, sauf les motifs (refusés). */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

import { HttpError } from "@elpis/common";

import { ToolRefusal } from "../tool-refusal";

import { ErreurEdition } from "../mcp/fs/edition";
import { nombreLignes } from "../mcp/fs/texte";
import { parseTemplate } from "../mcp/fs/pattern";
import type { ModelPattern } from "../mcp/fs/pattern";
import { traiter } from "./calcul-fil";
import { TEXT_CALLS } from "./text-calls";
import type { TextCall } from "./text-calls";
import type { ActionRegex, RequeteFil, ReponseFil, ResultatFil, ResultatRegex } from "./calcul-fil";
import type { SpecRemplacement } from "./remplacement";

/** Marge laissée au thread au-delà de l'échéance d'un lot avant de le tuer. */
const GRACE_MS = 2_000;
/** Time limit for applying one file. */
const DELAI_UN_MS = 30_000;
/** Time limit for the text of a .docx (10 MB at most). */
const DELAI_DOCX_MS = 60_000;
/** Délai d'une recherche de motif (un fichier, ou un paquet de lignes d'un gros fichier). */
const DELAI_REGEX_MS = 10_000;
/** Time limit for the work of a tool on one text. */
const DELAI_TEXT_MS = 10_000;
/** Below these sizes the work of a tool on a text stays in place: starting a thread would cost more. */
const IN_PLACE_MAX = 16_384;
const IN_PLACE_EDIT_MAX = 32_768;
const IN_PLACE_DIFF_MAX = 262_144;
const IN_PLACE_LINES = 2000;
/** Threads alive at once, all accounts together. */
const MAX_THREADS = 24;
/** Temps de thread d'un appel d'outil, en délais de recherche (gros fichier en flux, lot de fichiers). */
const BUDGET_REGEX_DELAIS = 12;
export const REGEX_LENTE =
  "regex_timeout: the pattern took too long on this content and was stopped. Simplify it: remove nested or overlapping repetition such as (a|a)* or (.*x)+, anchor it, or search for a literal substring.";
export const REGEX_SANS_FIL =
  "regex_unavailable: the regex worker could not be started; use a literal search or tell the administrator.";

let delaiRegex = DELAI_REGEX_MS;

/** Délai d'une recherche de motif, remplaçable dans les tests. */
export function installerDelaiRegex(ms: number | null): void {
  delaiRegex = ms ?? DELAI_REGEX_MS;
}

/** Échéance dépassée ou thread arrêté : la requête n'a pas abouti. */
export class DelaiCalcul extends Error {
  override name = "DelaiCalcul";
}

/** `calcul-fil.mjs` à côté du bundle, sinon `calcul-fil.ts` (sources, chargé par tsx) ; `null` si aucun n'est là. */
function urlDuFil(): URL | null {
  return (
    ["./calcul-fil.mjs", "./calcul-fil.ts"]
      .map((nom) => new URL(nom, import.meta.url))
      .find((u) => u.protocol === "file:" && existsSync(fileURLToPath(u))) ?? null
  );
}

const vivantes = new Set<SessionCalcul>();

type SansId<T> = T extends unknown ? Omit<T, "id"> : never;

/** Thread d'UNE requête : ses lots et ses fichiers passent dans l'ordre ; une échéance dépassée ne tue que lui. */
export class SessionCalcul {
  private w: Worker | null = null;
  private suivant = 0;
  private readonly attentes = new Map<number, { ok: (r: ReponseFil) => void; ko: (e: Error) => void }>();
  private budgetRegex = delaiRegex * BUDGET_REGEX_DELAIS;

  private demarrer(): Worker | null {
    const url = urlDuFil();
    if (url === null) return null;
    const w = new Worker(url, {
      workerData: { elpis: "calcul" },
      ...(url.pathname.endsWith(".ts") ? { execArgv: ["--import", "tsx"] } : {}),
    });
    w.on("message", (m: ReponseFil) => {
      if ("pret" in m) return;
      const a = this.attentes.get(m.id);
      if (a === undefined) return;
      this.attentes.delete(m.id);
      a.ok(m);
    });
    const fin = (): void => {
      if (this.w === w) this.w = null;
      const enCours = [...this.attentes.values()];
      this.attentes.clear();
      for (const a of enCours) a.ko(new DelaiCalcul("computing thread stopped"));
    };
    w.on("error", fin);
    w.on("exit", fin);
    return w;
  }

  /** Requête au thread (démarré à la demande), tué si elle dépasse `delaiMs`. */
  private executer(r: SansId<RequeteFil>, delaiMs: number): Promise<ReponseFil> {
    const requete = { ...r, id: (this.suivant += 1) } as RequeteFil;
    if (this.w === null && vivantes.size >= MAX_THREADS)
      throw new HttpError(429, "Too many calculations at once: try again shortly.");
    this.w ??= this.demarrer();
    const w = this.w;
    if (w === null) {
      if (requete.op === "regex") throw new ToolRefusal(REGEX_SANS_FIL);
      return traiter(requete);
    }
    vivantes.add(this);
    return new Promise<ReponseFil>((ok, ko) => {
      const minuterie = setTimeout(() => void this.fermer(), Math.max(0, delaiMs));
      this.attentes.set(requete.id, {
        ok: (m) => {
          clearTimeout(minuterie);
          ok(m);
        },
        ko: (e) => {
          clearTimeout(minuterie);
          ko(e);
        },
      });
      w.postMessage(requete);
    });
  }

  /** Aperçu d'un lot : `[chemin, résultat]` dans l'ordre (arrêt à `place` ou à l'échéance) ; `null` si le thread a dû être tué. */
  async lot(
    spec: SpecRemplacement,
    chemins: string[],
    contenus: (Uint8Array | null)[],
    place: number,
    echeance: number,
  ): Promise<[string, ResultatFil][] | null> {
    try {
      const m = await this.executer(
        { op: "lot", spec, chemins, contenus, place, echeance },
        echeance - Date.now() + GRACE_MS,
      );
      return resultat(m, "lot");
    } catch (e) {
      if (e instanceof DelaiCalcul) return null;
      throw e;
    }
  }

  /** Application à un fichier relu : nouveau texte, raison ou rien ; `DelaiCalcul` au-delà de `delaiMs`. */
  async un(
    spec: SpecRemplacement,
    entree: { kind: string; link?: boolean },
    brut: Uint8Array | null,
    delaiMs = DELAI_UN_MS,
  ): Promise<ResultatFil> {
    return resultat(await this.executer({ op: "un", spec, entree, brut }, delaiMs), "un");
  }

  /** `_texte_docx` : texte brut d'un .docx ; `DelaiCalcul` au-delà de `delaiMs`. */
  async docx(donnees: Uint8Array, delaiMs = DELAI_DOCX_MS): Promise<string> {
    return resultat(await this.executer({ op: "docx", donnees }, delaiMs), "docx");
  }

  /** Work on a text (first argument), in the thread when its strings are long; too slow: refusal read by the model. */
  async text<K extends TextCall>(
    call: K,
    ...args: Parameters<(typeof TEXT_CALLS)[K]>
  ): Promise<Awaited<ReturnType<(typeof TEXT_CALLS)[K]>>> {
    type Result = Awaited<ReturnType<(typeof TEXT_CALLS)[K]>>;
    const max = call.startsWith("diff")
      ? IN_PLACE_DIFF_MAX
      : call === "edit"
        ? IN_PLACE_EDIT_MAX
        : IN_PLACE_MAX;
    const isSmall = (a: unknown): boolean =>
      typeof a === "string"
        ? a.length < max && nombreLignes(a) <= IN_PLACE_LINES
        : JSON.stringify(a).length < IN_PLACE_MAX;
    if (args.every(isSmall))
      return (await (TEXT_CALLS[call] as (...a: typeof args) => unknown)(...args)) as Result;
    try {
      return resultat<Result>(await this.executer({ op: "text", call, args }, DELAI_TEXT_MS), "text");
    } catch (e) {
      if (e instanceof DelaiCalcul) throw new ToolRefusal(`${call}: this text takes too long to process.`);
      throw e;
    }
  }

  /** Recherche d'un motif compilé ; échéance dépassée : thread tué, `ToolRefusal` lue par le modèle, et plus aucune recherche pour cet appel. */
  private async regex<T extends ResultatRegex>(motif: ModelPattern, action: ActionRegex): Promise<T> {
    if (this.budgetRegex <= 0) throw new ToolRefusal(REGEX_LENTE);
    const debut = Date.now();
    try {
      const delai = Math.min(delaiRegex, this.budgetRegex);
      return resultat<T>(await this.executer({ op: "regex", motif, action }, delai), "regex");
    } catch (e) {
      if (!(e instanceof DelaiCalcul)) throw e;
      this.budgetRegex = 0;
      throw new ToolRefusal(REGEX_LENTE);
    } finally {
      this.budgetRegex -= Date.now() - debut;
    }
  }

  /** Indices croissants des `lignes` où le motif trouve. */
  lignes(motif: ModelPattern, lignes: readonly string[]): Promise<Uint32Array> {
    if (!lignes.length) return Promise.resolve(new Uint32Array(0));
    const longueurs = Uint32Array.from(lignes, (l) => l.length);
    return this.regex<Uint32Array>(motif, { quoi: "lignes", texte: lignes.join(""), longueurs });
  }

  /** Le motif trouve-t-il quelque part dans `texte` ? */
  present(motif: ModelPattern, texte: string): Promise<boolean> {
    return this.regex<boolean>(motif, { quoi: "present", texte });
  }

  /** Début et fin de chaque correspondance à la suite, en unités UTF-16. */
  occurrences(motif: ModelPattern, texte: string): Promise<Uint32Array> {
    return this.regex<Uint32Array>(motif, { quoi: "occurrences", texte });
  }

  /** Remplacement des `count` premières occurrences (toutes si 0) : gabarit analysé ici avant toute recherche (un gabarit invalide est refusé), remplacement dans le thread. */
  async subn(motif: ModelPattern, repl: string, texte: string, count = 0): Promise<[string, number]> {
    const gabarit = parseTemplate(repl, motif);
    return this.regex<[string, number]>(motif, { quoi: "subn", gabarit, texte, count });
  }

  /** Thread tué (requêtes en cours : `DelaiCalcul`). */
  async fermer(): Promise<void> {
    vivantes.delete(this);
    const w = this.w;
    this.w = null;
    if (w !== null) await w.terminate();
  }
}

function resultat<T>(m: ReponseFil, cle: "lot" | "un" | "docx" | "regex" | "text"): T {
  if ("erreur" in m) {
    const e = m.erreur;
    if (e.statut !== undefined) throw new HttpError(e.statut, e.detail);
    if (e.extra !== undefined) throw new ErreurEdition(e.message, e.extra);
    throw Object.assign(new Error(e.message), { name: e.nom });
  }
  return (m as Record<string, unknown>)[cle] as T;
}

/** `f` avec un thread propre à la requête, tué à la fin. */
export async function avecFilCalcul<T>(f: (s: SessionCalcul) => Promise<T>): Promise<T> {
  const s = new SessionCalcul();
  try {
    return await f(s);
  } finally {
    await s.fermer();
  }
}

/** Arrêt de l'hôte : threads encore vivants tués. */
export async function arreterFilsCalcul(): Promise<void> {
  await Promise.all([...vivantes].map((s) => s.fermer()));
}
