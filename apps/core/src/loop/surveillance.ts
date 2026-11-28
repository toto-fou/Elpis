// SPDX-License-Identifier: MIT
/** apps/core/src/loop/surveillance.ts — traceur contexte/perf (NDJSON par jour et par process, `LLAMA_WATCH=1`) et rapport hors ligne. */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  arrondiPy,
  bestEffort,
  comparePointsDeCode,
  estDict,
  fixePy,
  isErrno,
  pyJsonDumps,
  warnThrottled,
  safeSlice,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

import {
  callArguments,
  callName,
  contentParts,
  isImageUrlPart,
  partText,
  resultId,
  textContent,
  toolCallsOf,
} from "../context/history-message";
import type { HistoryMessage } from "../context/history-message";
import type { ReportedTimings, ReportedUsage } from "../llm/usage";

const HEAD_CHARS = 160;
const PRUNE_MARKER = "chars omitted — tool history compaction";
const VISION_MARKER = "previous screenshot elided";
const VRAIS = new Set(["1", "true", "yes", "on"]);

function drapeau(nom: string): boolean {
  return VRAIS.has((process.env[nom] ?? "").trim().toLowerCase());
}

export function watchEnabled(): boolean {
  return drapeau("LLAMA_WATCH");
}

function watchDir(): string {
  return (process.env["LLAMA_WATCH_DIR"] ?? "").trim() || path.join("traces", "llm-watch");
}

function jour(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

/** Une ligne NDJSON (fichier du jour et du process) ; un échec est tracé. */
function ecrire(record: Dict): void {
  try {
    const d = watchDir();
    mkdirSync(d, { recursive: true });
    appendFileSync(
      path.join(d, `watch-${jour()}-${process.pid}.ndjson`),
      pyJsonDumps(record, { ensureAscii: false, separators: [",", ":"] }) + "\n",
      "utf-8",
    );
  } catch (e) {
    warnThrottled("[watch] record write", e);
  }
}

/** Summary of ONE message of the assembled prompt (size, markers, excerpt). */
export function msgEntry(i: number, m: HistoryMessage): Dict {
  const role = m["role"];
  const text = textContent(m);
  const parts = contentParts(m);
  const e: Dict = { i, role };
  const complet = drapeau("LLAMA_WATCH_FULL");
  if (text !== null) {
    e["chars"] = text.length;
    if (role === "tool") {
      const id = resultId(m);
      if (id !== null) e["tcid"] = id;
      if (text.includes(PRUNE_MARKER)) e["pruned"] = true;
    }
    if (complet) e["content"] = text;
    else if (text) e["head"] = safeSlice(text, 0, HEAD_CHARS);
  } else if (parts !== null) {
    const txt = parts.map((p) => partText(p) ?? "").join("");
    e["chars"] = txt.length;
    e["imgs"] = parts.filter(isImageUrlPart).length;
    if (parts.some((p) => partText(p)?.includes(VISION_MARKER))) e["vision_pruned"] = true;
    if (complet) e["content"] = txt;
    else if (txt) e["head"] = safeSlice(txt, 0, HEAD_CHARS);
  }
  const calls = toolCallsOf(m);
  if (Array.isArray(calls))
    e["tool_calls"] = calls.filter(estDict).map((tc) => {
      const args = callArguments(tc);
      return {
        name: callName(tc),
        args_chars: typeof args === "string" ? args.length : args === null ? 0 : JSON.stringify(args).length,
      };
    });
  return e;
}

export interface AppelSurveille {
  chatId: string | null;
  path: string;
  iteration: number | null;
  model: string | null;
  messages: readonly unknown[] | null;
  toolsPayload: readonly unknown[] | null;
  usage: ReportedUsage;
  timings: ReportedTimings;
  fit?: Dict | null;
  extra?: Dict | null;
}

const timingEntries = (t: ReportedTimings): [string, number | undefined][] => [
  ["prompt_n", t.promptN],
  ["prompt_ms", t.promptMs],
  ["predicted_n", t.predictedN],
  ["predicted_ms", t.predictedMs],
  ["cache_n", t.cacheN],
];

/** Enregistrement d'UN appel LLM (vue envoyée + mesure réelle du serveur), sans horodatage. */
export function recordLlmCall(a: AppelSurveille): Dict {
  const { usage, timings } = a;
  const rec: Dict = {
    kind: "llm_call",
    chat: a.chatId || "",
    path: a.path,
    iter: a.iteration,
    model: a.model || "",
  };
  if (a.messages && a.messages.length) {
    const entrees = a.messages.flatMap((m, i) => (estDict(m) ? [msgEntry(i, m)] : []));
    rec["n_msgs"] = entrees.length;
    rec["total_chars"] = entrees.reduce((n, e) => n + num(e["chars"]), 0);
    rec["head_chars"] = entrees.find((e) => e["role"] === "system")?.["chars"] ?? 0;
    rec["msgs"] = entrees;
  }
  if (a.toolsPayload && a.toolsPayload.length) {
    const chars = bestEffort(
      "[watch] tools payload size",
      () => pyJsonDumps(a.toolsPayload ?? [], { ensureAscii: false, sortKeys: true }).length,
    );
    rec["tools"] = chars === undefined ? { n: a.toolsPayload.length } : { n: a.toolsPayload.length, chars };
  }
  const pt = usage.prompt;
  rec["usage"] = { prompt_tokens: pt, completion_tokens: usage.completion };
  rec["timings"] = Object.fromEntries(timingEntries(timings).filter(([, v]) => v !== undefined));
  if (pt > 0 && timings.promptN !== undefined) {
    const reused = Math.max(0, pt - timings.promptN);
    rec["kv"] = { reused, ratio: arrondiPy(reused / pt, 4) };
  }
  if (a.fit && Object.keys(a.fit).length) rec["fit"] = a.fit;
  if (a.extra && Object.keys(a.extra).length) rec["extra"] = a.extra;
  return rec;
}

/** Journalise UN appel LLM ; no-op si `LLAMA_WATCH` est inactif. */
export function watchLlmCall(a: AppelSurveille): void {
  if (!watchEnabled()) return;
  bestEffort("[watch] LLM call record", () => {
    const { kind, ...reste } = recordLlmCall(a);
    ecrire({ kind, ts: arrondiPy(Date.now() / 1000, 3), ...reste });
  });
}

/** Journalise UNE exécution d'outil (tailles, durée, statut). */
export function watchToolCall(t: {
  chatId: string | null;
  iteration: number | null;
  tool: string;
  argsChars: number;
  resultChars: number;
  durationMs: number;
  status: string;
}): void {
  if (!watchEnabled()) return;
  ecrire({
    kind: "tool",
    ts: arrondiPy(Date.now() / 1000, 3),
    chat: t.chatId || "",
    iter: t.iteration,
    tool: t.tool,
    args_chars: Math.trunc(t.argsChars),
    result_chars: Math.trunc(t.resultChars),
    ms: Math.trunc(t.durationMs),
    status: t.status,
  });
}

function fmtK(n: number): string {
  return Math.abs(n) >= 1000 ? `${fixePy(n / 1000, 1)}k` : String(Math.trunc(n));
}

function charger(chemins: readonly string[]): Dict[] {
  const sortie: Dict[] = [];
  for (const p of chemins) {
    let texte: string;
    try {
      texte = readFileSync(p, "utf-8");
    } catch (e) {
      if (!isErrno(e, "ENOENT")) warnThrottled("[watch] file read", e);
      continue;
    }
    for (const brute of texte.split("\n")) {
      const ligne = brute.trim();
      if (!ligne) continue;
      try {
        const r: unknown = JSON.parse(ligne);
        if (estDict(r)) sortie.push(r);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
      }
    }
  }
  return sortie.sort((a, b) => Number(a["ts"] ?? 0) - Number(b["ts"] ?? 0));
}

const champ = (r: Dict, k: string): Dict => (estDict(r[k]) ? r[k] : {});
/** A number of a trace line; anything else is 0. */
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const text = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

/** Synthèse des traces par chat : volumétrie, efficacité du cache KV, pires itérations, messages et outils lourds. */
export function report(chemins: readonly string[]): string {
  const recs = charger(chemins);
  if (!recs.length) return "aucun record (fichiers vides ou LLAMA_WATCH inactif)";
  const calls = recs.filter((r) => r["kind"] === "llm_call");
  const tools = recs.filter((r) => r["kind"] === "tool");
  const lignes: string[] = [];
  const chats = [...new Set(recs.map((r) => text(r["chat"])))].sort(comparePointsDeCode);
  for (const chat of chats) {
    const cc = calls.filter((r) => r["chat"] === chat);
    const ct = tools.filter((r) => r["chat"] === chat);
    if (!cc.length && !ct.length) continue;
    lignes.push(`── chat ${chat || "(sans id)"} — ${cc.length} appel(s) LLM, ${ct.length} outil(s)`);
    if (cc.length) {
      const pt = cc.reduce((n, r) => n + num(champ(r, "usage")["prompt_tokens"]), 0);
      const gen = cc.reduce((n, r) => n + num(champ(r, "usage")["completion_tokens"]), 0);
      const pn = cc.reduce((n, r) => n + Math.trunc(num(champ(r, "timings")["prompt_n"])), 0);
      const pms = cc.reduce((n, r) => n + num(champ(r, "timings")["prompt_ms"]), 0);
      const reused = cc.reduce((n, r) => n + num(champ(r, "kv")["reused"]), 0);
      lignes.push(
        `   tokens soumis Σ=${fmtK(pt)}  générés Σ=${fmtK(gen)}  re-préfillés Σ=${fmtK(pn)}  prefill Σ=${fixePy(pms / 1000, 1)}s`,
      );
      if (pt)
        lignes.push(
          `   cache KV : réutilisé ${fmtK(reused)}/${fmtK(pt)} (${fixePy((100 * reused) / pt, 0)} %)`,
        );
      const pires = cc
        .filter((r) => Object.keys(champ(r, "kv")).length)
        .map((r, i) => [r, i] as const)
        .sort(([a, i], [b, j]) => num(champ(a, "kv")["ratio"]) - num(champ(b, "kv")["ratio"]) || i - j)
        .slice(0, 3)
        .map(([r]) => r);
      for (const r of pires)
        lignes.push(
          `   pire ratio : iter=${String(r["iter"] ?? null)} ratio=${fixePy(100 * num(champ(r, "kv")["ratio"]), 0)} % (prompt=${fmtK(num(champ(r, "usage")["prompt_tokens"]))}, re-préfillé=${fmtK(Math.trunc(num(champ(r, "timings")["prompt_n"])))})`,
        );
      const dernier = cc[cc.length - 1]!;
      const msgs = Array.isArray(dernier["msgs"]) ? (dernier["msgs"] as Dict[]) : [];
      if (msgs.length) {
        const lourds = msgs
          .map((e, i) => [e, i] as const)
          .sort(([a, i], [b, j]) => num(b["chars"]) - num(a["chars"]) || i - j)
          .slice(0, 5)
          .map(([e]) => e);
        lignes.push(
          "   messages les plus lourds (dernier appel) : " +
            lourds
              .map(
                (e) =>
                  `#${String(e["i"])} ${text(e["role"], "null")}${e["pruned"] ? "(élagué)" : ""} ${fmtK(num(e["chars"]))}c`,
              )
              .join(", "),
        );
        lignes.push(
          `   tête système : ${fmtK(num(dernier["head_chars"]))}c ; total : ${fmtK(num(dernier["total_chars"]))}c ; tools payload : ${fmtK(num(champ(dernier, "tools")["chars"]))}c`,
        );
      }
    }
    if (ct.length) {
      const parOutil = new Map<string, { n: number; out: number; max: number; ms: number; err: number }>();
      for (const t of ct) {
        const nom = text(t["tool"], "?");
        const a = parOutil.get(nom) ?? { n: 0, out: 0, max: 0, ms: 0, err: 0 };
        a.n += 1;
        a.out += num(t["result_chars"]);
        a.max = Math.max(a.max, num(t["result_chars"]));
        a.ms += num(t["ms"]);
        a.err += t["status"] === "error" ? 1 : 0;
        parOutil.set(nom, a);
      }
      lignes.push(
        "   outils : " +
          [...parOutil.entries()]
            .map((x, i) => [x, i] as const)
            .sort(([[, a], i], [[, b], j]) => b.out - a.out || i - j)
            .map(
              ([[nom, a]]) =>
                `${nom}×${a.n} (Σ${fmtK(a.out)}c, max ${fmtK(a.max)}c, Σ${fixePy(a.ms / 1000, 1)}s${a.err ? `, err ${a.err}` : ""})`,
            )
            .join(" · "),
      );
    }
  }
  return lignes.join("\n");
}
