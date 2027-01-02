// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/liste.ts — `list_files` (fs_tools.py) : liste, glob, recherche de texte par l'agent, métadonnées d'un fichier, filtre `since`, état Git et pagination par curseur. */
import { estErreurAgent } from "@elpis/sandbox";
import { safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { GrepHit, ListEntry, StatEntry } from "../../files";
import { getUsername, globMatch, ok } from "@elpis/mcp-tools";
import type { ContexteAppel } from "@elpis/mcp-tools";
import { toContainer } from "@elpis/security";

import { Space } from "../space";
import {
  errAgent,
  errAgentLien,
  grepLots,
  isOutsideLink,
  linkTarget,
  mime,
  nomDe,
  PROFONDEUR,
  relDe,
  statEntree,
  strErreur,
} from "./acces";
import { suffixe } from "./code";
import { decodeText } from "./codecs";
import { errFs, estValueError } from "./edition";
import type { ListFilesArguments } from "./fs-arguments-schema";
import { MAX_GREP } from "./lecture";
import { textLines } from "./lines";
import { parseSince } from "./since";
import { cleParcours, comparerCles, encodageBom, estTexte } from "./texte";

const MAX_LIST = 4000;
export const MAX_WALK = 50_000;
const SEARCH_MAX_BYTES = 20 * 1024 * 1024;
/** Dossiers de dépendances et de build écartés faute d'`exclude` explicite. */
export const DEFAULT_DEP_EXCLUDES = [
  "node_modules", "site-packages", "dist-info", "__pycache__", ".venv", "venv", ".tox", ".nox",
  ".mypy_cache", ".pytest_cache", ".ruff_cache", ".gradle", "vendor", "target",
] as const; // prettier-ignore

/** `_git_status_map` : statut porcelain des chemins relatifs au dossier listé, ou la raison de son absence. */
async function etatGit(esp: Space, rel: string): Promise<[Map<string, string>, string | null]> {
  const pourquoi = (r: { timed_out: boolean; stderr: string; returncode: number }): string => {
    if (r.timed_out) return "git status timed out";
    const lastLine = r.stderr
      .trim()
      .split(/\r\n|\r|\n/u)
      .pop();
    return safeSlice(lastLine || `git exited with ${r.returncode}`, 0, 200);
  };
  let sortie: string;
  let prefixe: string;
  try {
    const pp = await esp.git(rel, ["rev-parse", "--show-prefix"], { timeoutS: 2, maxOut: 1 << 16 });
    if (pp.returncode !== 0) return [new Map(), pourquoi(pp)];
    prefixe = pp.stdout.trim();
    const proc = await esp.git(rel, ["status", "--porcelain=v1"], { timeoutS: 2, maxOut: 4 << 20 });
    if (proc.returncode !== 0) return [new Map(), pourquoi(proc)];
    sortie = proc.stdout;
  } catch (e) {
    if (estErreurAgent(e)) return [new Map(), `git unavailable (${e.code})`];
    throw e;
  }
  const carte = new Map<string, string>();
  for (const ligne of sortie.split(/\r\n|\r|\n/u)) {
    if (ligne.length < 4) continue;
    const code = safeSlice(ligne, 0, 2);
    let chemin = ligne.slice(safeSlice(ligne, 0, 3).length).trim();
    const fleche = chemin.indexOf(" -> ");
    if (fleche >= 0) chemin = chemin.slice(fleche + 4);
    if (prefixe) {
      if (!chemin.startsWith(prefixe)) continue;
      chemin = chemin.slice(prefixe.length);
    }
    carte.set(chemin, code);
  }
  return [carte, null];
}

type Entree = [string, ListEntry];

/** `stat` groupé des liens d'une page, coupé en deux quand la réponse dépasse la borne du client. */
async function statsLiens(esp: Space, rels: readonly string[]): Promise<StatEntry[]> {
  try {
    return await esp.stats(rels);
  } catch (e) {
    if (!estErreurAgent(e) || e.code !== "too_large" || rels.length < 2) throw e;
    const m = rels.length >> 1;
    return [...(await statsLiens(esp, rels.slice(0, m))), ...(await statsLiens(esp, rels.slice(m)))];
  }
}

/** Cible d'un lien lue par l'agent (jamais suivi hors du bac) : `broken` vaut `null` quand la cible sort du bac. */
function lienDe(e: StatEntry | undefined): Dict {
  const cible = e === undefined || e.kind === "error" ? null : linkTarget(e);
  if (cible === null) return { target: null, target_in_sandbox: null, broken: null };
  if (e !== undefined && isOutsideLink(e)) return { target: cible, target_in_sandbox: false, broken: null };
  return { target: cible, target_in_sandbox: true, broken: e?.kind === "link" };
}

/** `list_files` : enfants d'un dossier (ou arbre), glob, grep, ou métadonnées d'un fichier. */
export async function listFiles(a: ListFilesArguments, ctx: ContexteAppel): Promise<Dict> {
  const username = getUsername(ctx);
  let relRacine = "";
  let espace: Space | null = null;
  try {
    const esp = await Space.forUser(username);
    espace = esp;
    relRacine = relDe(esp.racine, a.path);
    const racine = toContainer(relRacine);
    const eRacine = await esp.stat(relRacine);
    if (eRacine.kind === "missing") return errFs("not_found", "", { path: racine });
    const cap = Math.max(1, Math.min(a.max_results, MAX_LIST));

    if (eRacine.kind !== "dir") {
      if (eRacine.kind !== "file")
        return errFs(
          "not_a_regular_file",
          "FIFOs, sockets, device files and symlinks leaving /work are not read.",
        );
      const taille = Number(eRacine.size);
      const tete = (await esp.read(relRacine, { length: 8192, maxBytes: 8192 })).data;
      if (a.search_text) {
        const aiguille = a.ignore_case ? a.search_text.toLowerCase() : a.search_text;
        if (taille > 300_000 || !estTexte(tete))
          return errFs(
            "not_greppable",
            "Binary file or > 300 KB — use read_file(grep=…), or grep in a shell.",
          );
        const data = decodeText(
          (await esp.read(relRacine, { maxBytes: 300_000 + (1 << 16) })).data,
          "utf-8",
          "replace",
        );
        const hits: Dict[] = [];
        const nom = nomDe(esp, relRacine);
        const lignes = textLines(data);
        for (let i = 0; i < lignes.length; i++) {
          const ligne = lignes[i] as string;
          if (!(a.ignore_case ? ligne.toLowerCase() : ligne).includes(aiguille)) continue;
          hits.push({
            file: nom,
            rel: relRacine,
            path: racine,
            line: i + 1,
            text: ligne.length <= 260 ? ligne : `${safeSlice(ligne, 0, 260)}…`,
          });
          if (hits.length >= Math.min(cap, MAX_GREP))
            return ok({ action: "grep", path: racine, count: hits.length, hits, truncated: true });
        }
        return ok({ action: "grep", path: racine, count: hits.length, hits, truncated: false });
      }
      const info = statEntree(esp, relRacine, eRacine);
      if (eRacine.link) Object.assign(info, { symlink: true, target: eRacine.target });
      info["mime"] = mime(esp, relRacine, eRacine);
      const texte = estTexte(tete);
      info["content_type"] = texte ? "text" : "binary";
      if (texte) info["encoding"] = encodageBom(tete);
      if (a.details && taille <= 10_000_000) {
        const h = await esp.stat(relRacine, { hash: true, hashMax: 10_000_000 });
        info["sha256"] = "sha256" in h ? (h.sha256 ?? "") : "";
      }
      return ok({ action: "stat", ...info });
    }

    const explicites = a.exclude.filter((e) => e);
    const exclusParDefaut = !explicites.length;
    const motifs = explicites.length ? explicites : [...DEFAULT_DEP_EXCLUDES];
    const recursif =
      a.recursive || Boolean(a.pattern && (a.pattern.includes("/") || a.pattern.includes("**")));
    const brute = await esp.list(relRacine, {
      depth: recursif || a.search_text ? PROFONDEUR : 1,
      maxEntries: MAX_WALK,
      hidden: a.include_hidden,
      ...(exclusParDefaut ? { prune: motifs } : { exclude: motifs }),
    });
    const nomsEcartes = new Set<string>();
    const liste = exclusParDefaut
      ? {
          ...brute,
          entries: brute.entries.filter((x) => {
            const nom = x.path.slice(x.path.lastIndexOf("/") + 1);
            if (!(DEFAULT_DEP_EXCLUDES as readonly string[]).includes(nom)) return true;
            nomsEcartes.add(nom);
            return false;
          }),
        }
      : brute;
    const parcoursTronque = liste.truncated;
    const prefixe = relRacine ? `${relRacine}/` : "";
    const entrees: Entree[] = liste.entries.map((x): Entree => [x.path.slice(prefixe.length), x]);
    const cles = new Map(entrees.map((rx) => [rx, cleParcours(rx[0], rx[1].kind === "dir")]));
    entrees.sort((x, y) => comparerCles(cles.get(x) ?? [], cles.get(y) ?? []));

    if (a.search_text) {
      const fichiers = entrees
        .filter(([r, x]) => x.kind === "file" && (!a.pattern || globMatch(r, a.pattern)))
        .map(([r]) => prefixe + r);
      const [trouves, bilan] = await grepLots(esp, fichiers, a.search_text, {
        ignoreCase: a.ignore_case,
        maxFileBytes: SEARCH_MAX_BYTES,
        maxHits: Math.min(cap, MAX_GREP),
      });
      const hits = trouves
        .filter((h): h is GrepHit => "line" in h)
        .map((h) => ({
          file: h.file.slice(prefixe.length),
          rel: h.file,
          path: toContainer(h.file),
          line: h.line,
          text: h.text,
        }));
      if (bilan.hits_truncated)
        return ok({
          action: "grep",
          path: racine,
          count: hits.length,
          hits,
          truncated: true,
          hint: "Refine with pattern= or smaller search_text.",
        });
      const extra: Dict = {};
      if (bilan.skipped_large) extra["skipped_large"] = bilan.skipped_large;
      if (bilan.skipped_binary) extra["skipped_binary"] = bilan.skipped_binary;
      if (parcoursTronque) extra["walk_truncated"] = true;
      if (Object.keys(extra).length)
        extra["hint"] =
          "Some files were NOT searched (see skipped_large / skipped_binary / walk_truncated): narrow path=, or run grep -rn in a shell for them.";
      const unreadable = liste.errors + bilan.skipped_unreadable;
      if (unreadable) extra["skipped_unreadable"] = unreadable;
      return ok({
        action: "grep",
        path: racine,
        count: hits.length,
        hits,
        truncated: parcoursTronque,
        ...extra,
      });
    }

    const seuil = a.since ? parseSince(a.since) : null;
    const items = entrees.filter(
      ([r, x]) =>
        (!a.pattern || globMatch(r, a.pattern)) && (seuil === null || Number(x.mtime_ns) / 1e9 >= seuil),
    );
    const dossier = (x: ListEntry): boolean => x.kind === "dir";
    if (a.sort_by === "size") {
      const cles = new Map(items.map((rx) => [rx, dossier(rx[1]) ? 0n : -BigInt(rx[1].size)]));
      items.sort((x, y) => {
        const [p, q] = [cles.get(x) ?? 0n, cles.get(y) ?? 0n];
        return p < q ? -1 : p > q ? 1 : 0;
      });
    } else if (a.sort_by === "mtime") {
      const dates = new Map(items.map((rx) => [rx, BigInt(rx[1].mtime_ns)]));
      items.sort((x, y) => {
        const [p, q] = [dates.get(x) ?? 0n, dates.get(y) ?? 0n];
        return p > q ? -1 : p < q ? 1 : 0;
      });
    } else {
      const nom = new Map(items.map((rx) => [rx, rx[0].slice(rx[0].lastIndexOf("/") + 1).toLowerCase()]));
      items.sort((x, y) => {
        const [p, q] = [nom.get(x) ?? "", nom.get(y) ?? ""];
        return (dossier(x[1]) ? 0 : 1) - (dossier(y[1]) ? 0 : 1) || (p < q ? -1 : p > q ? 1 : 0);
      });
    }

    let debut = 0;
    if (a.cursor) {
      const k = items.findIndex(([r]) => r === a.cursor);
      if (k >= 0) debut = k + 1;
    }
    const pageItems = items.slice(debut, debut + cap);
    const tronque = parcoursTronque || items.length > debut + cap;
    const suivant = tronque && pageItems.length ? (pageItems[pageItems.length - 1] as Entree)[0] : "";
    const [git, erreurGit] = a.include_git_status
      ? await etatGit(esp, relRacine)
      : [new Map<string, string>(), null];

    const liensPage = pageItems.filter(([, x]) => x.kind === "link").map(([r]) => r);
    const liens = new Map<string, Dict>();
    if (liensPage.length) {
      const st = await statsLiens(
        esp,
        liensPage.map((r) => prefixe + r),
      );
      liensPage.forEach((r, k) => liens.set(r, lienDe(st[k])));
    }
    let sortie: unknown[];
    if (a.details)
      sortie = pageItems.map(([r, x]) => {
        const info: Dict = { ...statEntree(esp, prefixe + r, x), ...liens.get(r) };
        if (a.include_git_status && git.has(r)) info["git_status"] = git.get(r);
        return info;
      });
    else sortie = pageItems.map(([r, x]) => r + (dossier(x) ? "/" : ""));

    const resultat = ok({
      action: "list",
      path: racine,
      count: sortie.length,
      items: sortie,
      truncated: tronque,
    });
    if (eRacine.kind === "dir" && eRacine.link)
      Object.assign(resultat, { symlink: true, target: eRacine.target });
    const speciaux = pageItems.filter(([, x]) => x.kind === "other").map(([r]) => r);
    if (!a.details && liens.size) resultat["symlinks"] = Object.fromEntries(liens);
    if (!a.details && speciaux.length) resultat["special_files"] = speciaux;
    if (nomsEcartes.size) {
      resultat["excluded_default"] = [...nomsEcartes].sort();
      resultat["hint_excluded"] =
        "Dependency/build folders skipped by default (listed in excluded_default). exclude=[] does NOT disable this: pass any explicit exclude list that omits them, e.g. exclude=['.git'], to list them.";
    }
    if (liste.errors) resultat["skipped_unreadable"] = liste.errors;
    if (seuil !== null) resultat["since_cutoff"] = seuil;
    if (!items.length && a.pattern && !recursif)
      resultat["hint"] = "0 match at depth 1; retry with recursive=True";
    if (a.include_git_status) {
      const vus = new Set(pageItems.map(([r]) => r));
      resultat["git_status"] = Object.fromEntries([...git].filter(([q]) => vus.has(q)));
      if (erreurGit) resultat["git_status_error"] = erreurGit;
    }
    if (suivant) {
      resultat["next_cursor"] = suivant;
      resultat["hint"] = "Call again with cursor=next_cursor for more results.";
    }
    if (parcoursTronque) {
      resultat["walk_truncated"] = true;
      resultat["hint"] =
        `Tree too large (>${MAX_WALK} entries scanned); results are partial. Narrow with pattern= or exclude=, or list a subdirectory.`;
    }
    if (a.summary) {
      let octets = 0n;
      const parExt = new Map<string, number>();
      let nFichiers = 0;
      let nDossiers = 0;
      let nLiens = 0;
      let nSpeciaux = 0;
      for (const [r, x] of items) {
        if (dossier(x)) nDossiers++;
        else if (x.kind === "link") nLiens++;
        else if (x.kind !== "file") nSpeciaux++;
        else {
          nFichiers++;
          octets += BigInt(x.size);
          const ext = suffixe(r).toLowerCase() || "(none)";
          parExt.set(ext, (parExt.get(ext) ?? 0) + 1);
        }
      }
      resultat["summary"] = {
        total_items: items.length,
        files: nFichiers,
        dirs: nDossiers,
        total_bytes: Number(octets),
        extensions: Object.fromEntries([...parExt].sort((x, y) => y[1] - x[1]).slice(0, 20)),
        ...(nLiens ? { symlinks: nLiens } : {}),
        ...(nSpeciaux ? { special_files: nSpeciaux } : {}),
      };
    }
    return resultat;
  } catch (e) {
    if (estErreurAgent(e))
      return espace === null ? errAgent(e, relRacine) : await errAgentLien(espace, e, relRacine);
    if (estValueError(e)) return errFs(e.message);
    return errFs(`unexpected: ${strErreur(e)}`);
  }
}
