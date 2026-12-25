// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/calcul-fil.ts — thread de calcul d'une requête (remplacements de l'éditeur, texte d'un .docx, motifs des outils) : un calcul coûteux n'occupe que lui (la boucle de l'hôte reste libre), tué à l'échéance. */
import { parentPort, workerData } from "node:worker_threads";

import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";

import type { TextCall } from "./text-calls";
import { matcher, matches, substitute } from "../mcp/fs/pattern";
import type { ModelPattern, TemplatePiece } from "../mcp/fs/pattern";
import { texteDocx } from "../office/docx";
import { remplacement, Remplaceur } from "./remplacement";
import type { Echantillon, SpecRemplacement } from "./remplacement";

/** Résultat transmis : échantillons et nombre (aperçu), ou nouveau texte (application), ou raison, ou rien. */
export type ResultatFil = { n: number; echantillons: Echantillon[]; nouveau?: string } | string | null;

/** Recherche d'un motif déjà compilé : par ligne (`longueurs` découpe `texte`), présence, toutes les occurrences ou remplacement par un gabarit déjà analysé. */
export type ActionRegex =
  | { quoi: "lignes"; texte: string; longueurs: Uint32Array }
  | { quoi: "present"; texte: string }
  | { quoi: "occurrences"; texte: string }
  | { quoi: "subn"; gabarit: readonly TemplatePiece[]; texte: string; count: number };

export type ResultatRegex = Uint32Array | boolean | [string, number];

export type RequeteFil =
  | {
      id: number;
      op: "lot";
      spec: SpecRemplacement;
      chemins: string[];
      contenus: (Uint8Array | null)[];
      place: number;
      echeance: number;
    }
  | {
      id: number;
      op: "un";
      spec: SpecRemplacement;
      entree: { kind: string; link?: boolean };
      brut: Uint8Array | null;
    }
  | { id: number; op: "docx"; donnees: Uint8Array }
  | { id: number; op: "text"; call: TextCall; args: readonly unknown[] }
  | { id: number; op: "regex"; motif: ModelPattern; action: ActionRegex };

/** Erreur transmise ; `statut` et `detail` pour une `HttpError`. */
interface ErreurFil {
  nom: string;
  message: string;
  statut?: number;
  detail?: unknown;
  /** Details of a refused edit. */
  extra?: Dict;
}

export type ReponseFil =
  | { id: number; lot: [string, ResultatFil][] }
  | { id: number; un: ResultatFil }
  | { id: number; docx: string }
  | { id: number; text: unknown }
  | { id: number; regex: ResultatRegex }
  | { id: number; erreur: ErreurFil }
  | { pret: true };

let derniere: { cle: string; r: Remplaceur } | null = null;

function remplaceur(spec: SpecRemplacement): Remplaceur {
  const cle = JSON.stringify(spec);
  if (derniere?.cle !== cle) derniere = { cle, r: new Remplaceur(spec) };
  return derniere.r;
}

/** `_remplacements_lot` : dans l'ordre, arrêt à `place` fichiers modifiables ou à l'échéance (`Date.now()`). */
function traiterLot(r: Extract<RequeteFil, { op: "lot" }>): [string, ResultatFil][] {
  const rem = remplaceur(r.spec);
  const sortie: [string, ResultatFil][] = [];
  let place = r.place;
  for (const [i, rel] of r.chemins.entries()) {
    if (place <= 0 || Date.now() > r.echeance) break;
    const res = remplacement({ kind: "file" }, r.contenus[i] ?? null, rem);
    sortie.push([
      rel,
      res !== null && typeof res === "object" ? { n: res.n, echantillons: res.echantillons } : res,
    ]);
    if (res !== null && typeof res === "object") place -= 1;
  }
  return sortie;
}

/** `_remplacement` d'un fichier relu pour l'application : nouveau texte et nombre. */
function traiterUn(r: Extract<RequeteFil, { op: "un" }>): ResultatFil {
  const res = remplacement(r.entree, r.brut, remplaceur(r.spec));
  return res !== null && typeof res === "object"
    ? { n: res.n, echantillons: res.echantillons, nouveau: res.nouveau }
    : res;
}

function traiterRegex(m: ModelPattern, a: ActionRegex): ResultatRegex {
  if (a.quoi === "present") return matcher(m)(a.texte);
  if (a.quoi === "subn") return substitute(m, a.gabarit, a.texte, a.count);
  const sortie: number[] = [];
  if (a.quoi === "occurrences")
    for (const c of matches(m, a.texte)) sortie.push(c.index, c.index + c[0].length);
  else {
    const trouve = matcher(m);
    let pos = 0;
    for (const [k, n] of a.longueurs.entries()) {
      if (trouve(a.texte.slice(pos, pos + n))) sortie.push(k);
      pos += n;
    }
  }
  return Uint32Array.from(sortie);
}

/** Une requête traitée : son résultat, ou l'erreur levée. */
export async function traiter(r: RequeteFil): Promise<ReponseFil> {
  try {
    if (r.op === "text") {
      // Loaded on demand: a search of a pattern needs none of it.
      const { TEXT_CALLS } = await import("./text-calls");
      return {
        id: r.id,
        text: await (TEXT_CALLS[r.call] as (...a: readonly unknown[]) => unknown)(...r.args),
      };
    }
    if (r.op === "lot") return { id: r.id, lot: traiterLot(r) };
    if (r.op === "un") return { id: r.id, un: traiterUn(r) };
    if (r.op === "regex") return { id: r.id, regex: traiterRegex(r.motif, r.action) };
    return {
      id: r.id,
      docx: texteDocx(Buffer.from(r.donnees.buffer, r.donnees.byteOffset, r.donnees.byteLength)),
    };
  } catch (e) {
    const id = r.id;
    if (e instanceof HttpError)
      return { id, erreur: { nom: e.name, message: e.message, statut: e.statusCode, detail: e.detail } };
    if (!(e instanceof Error)) return { id, erreur: { nom: "Error", message: String(e) } };
    const extra = "extra" in e ? { extra: e.extra as Dict } : {};
    return { id, erreur: { nom: e.name, message: e.message, ...extra } };
  }
}

/** Requêtes traitées dans l'ordre d'arrivée. */
function servir(): void {
  const port = parentPort;
  if (port === null) return;
  port.on("message", (r: RequeteFil) => void traiter(r).then((m) => port.postMessage(m)));
  port.postMessage({ pret: true } satisfies ReponseFil);
}

if ((workerData as { elpis?: unknown } | null)?.elpis === "calcul") servir();
