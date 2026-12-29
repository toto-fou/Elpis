// SPDX-License-Identifier: MIT
/** apps/core/src/turn/admission.ts — entry guards of a turn: presence lock ("one generation at a time per conversation"), handover after a Stop, reservation until the turn claims it, manual compressions in flight. */
import { isDeepStrictEqual } from "node:util";

import { estDict, HttpError } from "@elpis/common";
import { performance } from "node:perf_hooks";

import { journal } from "../journal";
import { isChatCancelled, verrousChat } from "./etat";
import type { JetonVerrou } from "./etat";

const log = journal("uvicorn.error");

const PENDING_GEN_LOCK_TTL_S = 120.0;
const PENDING_GEN_LOCK_WATCHDOG_S = 30.0;
const HANDOVER_WAIT_S = 12.0;
const HANDOVER_PAS_S = 0.2;

interface Reservation {
  readonly jeton: JetonVerrou;
  readonly ts: number;
}

/** Verrous pris par la route et pas encore réclamés par le tour, par `uid\0chat`. */
export const pendingGenLocks = new Map<string, Reservation>();

const cleReservation = (uid: number, chatId: string): string => `${uid}\x00${chatId}`;

const monotone = (): number => performance.now() / 1000;

/** Relâche CETTE réservation si elle n'a toujours pas été réclamée (une plus récente du même chat n'est pas touchée). */
function releaseUnclaimedGenLock(cle: string, entree: Reservation): void {
  if (pendingGenLocks.get(cle) !== entree) return;
  pendingGenLocks.delete(cle);
  verrousChat.release(entree.jeton);
  log.warn(
    "[chat_stream] reserved presence lock never claimed (client left before the stream) — released " +
      `by the safety net: ${JSON.stringify(cle.split("\x00"))}`,
  );
}

/** Relâche les réservations que le tour n'a jamais réclamées au-delà de 120 s. */
export function sweepPendingGenLocks(): void {
  const t = monotone();
  for (const [cle, e] of [...pendingGenLocks]) {
    if (t - e.ts <= PENDING_GEN_LOCK_TTL_S) continue;
    pendingGenLocks.delete(cle);
    verrousChat.release(e.jeton);
    log.warn(
      "[chat_stream] reserved presence lock never claimed (client disconnected before the stream) — " +
        `released: ${JSON.stringify(cle.split("\x00"))}`,
    );
  }
}

/** Réserve le verrou jusqu'à la réclamation par le tour, avec un filet à 30 s. */
export function reserverVerrou(uid: number, chatId: string, jeton: JetonVerrou): void {
  const cle = cleReservation(uid, chatId);
  const entree = { jeton, ts: monotone() };
  pendingGenLocks.set(cle, entree);
  setTimeout(() => releaseUnclaimedGenLock(cle, entree), PENDING_GEN_LOCK_WATCHDOG_S * 1000).unref();
}

/** Réclamation par le tour ; `null` si rien n'était réservé. */
export function reclamerVerrou(uid: number, chatId: string): Reservation | null {
  const cle = cleReservation(uid, chatId);
  const e = pendingGenLocks.get(cle) ?? null;
  pendingGenLocks.delete(cle);
  return e;
}

function tronque(m: unknown): boolean {
  if (!estDict(m) || m["role"] !== "assistant") return false;
  const err = m["image_error"];
  return m["isTruncated"] === true || (estDict(err) && err["code"] === "cancelled");
}

/** Le chat relu après une passation ne diffère-t-il de la base que par le partiel du run stoppé (ajouté, ou remplaçant le dernier assistant) ? */
export function handoverRebaselineOk(old: unknown, fresh: unknown): boolean {
  const a = Array.isArray(old) ? old : [];
  const f = Array.isArray(fresh) ? fresh : [];
  if (isDeepStrictEqual(f, a)) return true;
  if (!f.length || !tronque(f.at(-1))) return false;
  if (f.length === a.length + 1) return isDeepStrictEqual(f.slice(0, -1), a);
  if (
    f.length === a.length &&
    a.length &&
    estDict(a.at(-1)) &&
    (a.at(-1) as Record<string, unknown>)["role"] === "assistant"
  )
    return isDeepStrictEqual(f.slice(0, -1), a.slice(0, -1));
  return false;
}

/** The "gen" lock of the chat, or 409, or 503 when the process stops since the turn was admitted: its end waits for the locks held. After a Stop, waits up to 12 s for the previous run to unwind (`attendu` then gets `true`). */
export async function acquireGenPresence(
  uid: number,
  chatId: string,
  attendu?: boolean[],
  dormir: (s: number) => Promise<void> = (s) => new Promise((ok) => setTimeout(ok, s * 1000)),
): Promise<JetonVerrou> {
  refuseWhenClosed();
  let jeton = verrousChat.acquire("gen", uid, chatId);
  if (jeton !== null) return jeton;
  if (isChatCancelled(uid, chatId)) {
    const limite = monotone() + HANDOVER_WAIT_S;
    while (monotone() < limite) {
      await dormir(HANDOVER_PAS_S);
      refuseWhenClosed();
      jeton = verrousChat.acquire("gen", uid, chatId);
      if (jeton !== null) {
        attendu?.push(true);
        return jeton;
      }
    }
  }
  throw new HttpError(409, "generation_running");
}

// ── End of the process ───────────────────────────────────────────────────────

let closed = false;

/** The process is about to stop: turns in progress go on, new ones are refused. */
export function closeAdmission(): void {
  closed = true;
}

/** 503 once the process is about to stop: the page sends its message again after the restart. */
export function refuseWhenClosed(): void {
  if (closed) throw new HttpError(503, "server_restarting");
}

// ── Compressions manuelles ───────────────────────────────────────────────────

const compressions = new Map<string, JetonVerrou | null>();

export function manualCompressionActive(uid: number, chatId: string): boolean {
  return compressions.has(cleReservation(uid, chatId)) || verrousChat.isHeld("compact", uid, chatId);
}

/** Compaction en vol ; une seconde compaction concurrente ne remplace pas le jeton de la première (sinon il ne serait jamais rendu). */
export function manualCompressionBegin(uid: number, chatId: string): void {
  const cle = cleReservation(uid, chatId);
  const jeton = verrousChat.acquire("compact", uid, chatId);
  if (jeton !== null || !compressions.has(cle)) compressions.set(cle, jeton);
}

export function manualCompressionEnd(uid: number, chatId: string): void {
  const cle = cleReservation(uid, chatId);
  verrousChat.release(compressions.get(cle) ?? null);
  compressions.delete(cle);
}

/** Remet l'admission à zéro (tests). */
export function viderAdmissionPourTests(): void {
  pendingGenLocks.clear();
  compressions.clear();
  closed = false;
}
