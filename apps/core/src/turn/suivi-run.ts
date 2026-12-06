// SPDX-License-Identifier: MIT
/** apps/core/src/turn/suivi-run.ts — rejeu puis suite en direct du journal d'un run, pour se rattacher à un tour en cours (`/api/chat/{id}/run/events` de routes/chat_control.py). */
import { statSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { dormirMs, estErreurAnnulation, HttpError, integerFromText } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { verrousChat } from "./etat";
import { wholeNumber } from "./fields";
import { currentRun, isEnded, journalPath, lineNumber, readLines } from "./journal-run";
import type { JournalLine } from "./journal-run";

const PAUSE_S = 0.15;
const GRACE_S = 3.0;
const PING_S = 20.0;
const REVALIDATION_S = 60.0;

/** Horloge monotone et attente : remplaçables par les tests (horloge logique). */
interface ReglagesSuivi {
  maintenant: () => number;
  dormir: (s: number, signal: AbortSignal) => Promise<void>;
}

const DEFAUTS: ReglagesSuivi = {
  maintenant: () => performance.now() / 1000,
  dormir: (s, signal) =>
    dormirMs(s * 1000, signal).catch((e: unknown) => {
      if (!estErreurAnnulation(e)) throw e;
    }),
};
let reglages: ReglagesSuivi = { ...DEFAUTS };

export function reglerSuiviPourTests(r: Partial<ReglagesSuivi> | null): void {
  reglages = r === null ? { ...DEFAUTS } : { ...reglages, ...r };
}

interface SuiviRun {
  readonly uid: number;
  readonly chatId: string;
  readonly runId: string;
  readonly chemin: string;
  readonly fromSeq: number;
}

/** Run demandé (paramètre `run_id`, sinon le courant) et premier numéro à rendre ; 404 `run_not_found` s'il n'est pas le run courant du chat. */
export function preparerSuivi(
  uid: number,
  chatId: string,
  runIdDemande: string | null,
  from: string | null,
): SuiviRun {
  const cur = currentRun(uid, chatId);
  const runId = (runIdDemande ?? "").trim() || cur?.run_id;
  if (cur === null || !runId || cur.run_id !== runId) throw new HttpError(404, "run_not_found");
  const fromSeq = Math.max(0, (from ? integerFromText(from, { unbounded: true }) : undefined) ?? 0);
  return { uid, chatId, runId, chemin: journalPath(uid, chatId, runId) as string, fromSeq };
}

function absent(e: unknown): boolean {
  return (e as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

interface OptionsSuivi {
  readonly signal: AbortSignal;
  /** `stream_session_still_valid`, wrapped by `guardRevalidation` by the caller; a rejection ends the follow. */
  readonly revalider: () => Promise<boolean>;
}

/** Événements du run (`_s` = numéro de ligne, `_t` = heure d'émission en ms si la ligne la porte), `replay_done` à la fin du rejeu, puis `run_end`, `run_lost` ou `session_expired`. */
export async function* evenementsDuRun(s: SuiviRun, options: OptionsSuivi): AsyncGenerator<Dict> {
  const { signal } = options;
  let offset = 0;
  let replayDone = false;
  let lostSince: number | null = null;
  let lastPing = reglages.maintenant();
  let lastCheck = lastPing;
  let lastHeldProbe = 0.0;
  const rendre = function* (items: readonly JournalLine[]): Generator<Dict, boolean> {
    for (const it of items) {
      const seq = lineNumber(it);
      if (seq < s.fromSeq) continue;
      const heure = wholeNumber(it["t"]);
      const ev: Dict = heure === null ? { ...it.e, _s: seq } : { ...it.e, _s: seq, _t: heure };
      yield ev;
      if (ev["type"] === "run_end") return true;
    }
    return false;
  };
  for (;;) {
    let grew: boolean;
    try {
      grew = statSync(s.chemin).size > offset;
    } catch (e) {
      if (absent(e)) {
        yield { type: "run_lost", reason: "journal" };
        return;
      }
      grew = true;
    }
    let items: JournalLine[] = [];
    if (grew) {
      try {
        [items, offset] = readLines(s.chemin, offset);
      } catch (e) {
        if (!absent(e)) throw e;
        yield { type: "run_lost", reason: "journal" };
        return;
      }
    }
    if (yield* rendre(items)) return;
    const now = reglages.maintenant();
    if (now - lastCheck > REVALIDATION_S) {
      lastCheck = now;
      if (!(await options.revalider())) {
        yield { type: "session_expired" };
        return;
      }
    }
    if (now - lastPing > PING_S) {
      lastPing = now;
      yield { type: "ping" };
    }
    if (signal.aborted) return;
    if (items.length) {
      lostSince = null;
      continue;
    }
    if (!replayDone) {
      replayDone = true;
      yield { type: "replay_done" };
    }
    if (isEnded(s.uid, s.chatId, s.runId)) {
      if (yield* rendre(readLines(s.chemin, offset)[0])) return;
      yield { type: "run_end", status: "unknown" };
      return;
    }
    if (now - lastHeldProbe >= 1.0) {
      lastHeldProbe = now;
      if (!verrousChat.isHeld("gen", s.uid, s.chatId)) {
        lostSince = lostSince || now;
        if (now - lostSince > GRACE_S) {
          yield { type: "run_lost", reason: "worker" };
          return;
        }
      } else lostSince = null;
    }
    await reglages.dormir(PAUSE_S, signal);
  }
}
