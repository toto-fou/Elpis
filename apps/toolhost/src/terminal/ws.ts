// SPDX-License-Identifier: MIT
/** apps/toolhost/src/terminal/ws.ts — WebSocket ↔ PTY: welcome frame, binary output with backpressure, rate-limited input, resize, ping, quota, inactivity, the relay's 4001. */
import { estDict, warnThrottled } from "@elpis/common";
import WebSocket from "ws";
import type { RawData } from "ws";

import type { QuotaSource } from "../files";
import type { Journal } from "../journal";
import { lireTaille, parseControlFrame } from "./control-frame-schema";
import type { Consommateur, Terminal, Terminaux } from "./pty";
import { quotaOctets, usageBac } from "./quota";
import { redactedCause } from "../redacted-cause";

export const WS_INPUT_RATE_CAPACITY = 200;
export const WS_INPUT_RATE_REFILL = 100.0;
export const WS_MAX_CTRL_BYTES = 1024;
export const WS_QUOTA_INTERVAL_S = 20.0;
export const WS_QUOTA_WARN_PCT = 0.9;
const WS_INACTIVITE_S = 300;
/** Settings of the loop, changeable in tests: inactivity tick (5 s), period of the quota probe. */
export const reglagesWs = {
  ticMs: 5_000,
  intervalleQuotaS: WS_QUOTA_INTERVAL_S,
  inactiviteS: WS_INACTIVITE_S,
};
/** Messages kept while opening: beyond that, the socket is no longer read until the loop. */
const FILE_OUVERTURE = 32;
/** Beyond what waits to be sent, the PTY stops being read (queue of 128 chunks), resumed under the low threshold. */
const SEUIL_HAUT = 2 * 1024 * 1024;
const SEUIL_BAS = 512 * 1024;

interface ContexteWs {
  readonly terminaux: Terminaux;
  readonly rappel: QuotaSource;
  readonly journal: Journal;
  readonly arret?: AbortSignal | undefined;
}

/** Messages that arrived before the loop (opening checks), replayed in order; a close is noted. */
interface Tampon {
  readonly messages: { donnees: RawData; binaire: boolean }[];
  ferme: { code: number } | null;
  liberer(): void;
}

export function tamponner(socket: WebSocket): Tampon {
  const t: Tampon = {
    messages: [],
    ferme: null,
    liberer: () => {
      socket.off("message", surMessage);
      socket.off("close", surFermeture);
    },
  };
  const surMessage = (donnees: RawData, binaire: boolean): void => {
    t.messages.push({ donnees, binaire });
    if (t.messages.length >= FILE_OUVERTURE) socket.pause();
  };
  const surFermeture = (code: number): void => {
    t.ferme = { code };
  };
  socket.on("message", surMessage);
  socket.on("close", surFermeture);
  socket.on("error", () => undefined);
  return t;
}

/** End of an opening with no loop: buffer released; a 4001 from the relay (received or while closing) kills the account's PTYs. */
export function abandonner(socket: WebSocket, tampon: Tampon, uid: number, ctx: ContexteWs): void {
  tampon.liberer();
  const expire = (): void => {
    ctx.journal.info(`[PTY-WS] expired session reported by the relay uid=${uid}`);
    ctx.terminaux.tuerDuCompte(uid);
  };
  if (tampon.ferme !== null) {
    if (tampon.ferme.code === 4001) expire();
  } else if (socket.readyState === WebSocket.CLOSING) {
    socket.once("close", (code: number) => {
      if (code === 4001) expire();
    });
  }
}

function octets(donnees: RawData): Buffer {
  if (Buffer.isBuffer(donnees)) return donnees;
  if (Array.isArray(donnees)) return Buffer.concat(donnees);
  return Buffer.from(donnees);
}

/** Whether `texte` has more than `n` code points, without walking all of it. */
function plusDePointsDeCode(texte: string, n: number): boolean {
  if (texte.length <= n) return false;
  let i = 0;
  for (const c of texte) if (c && ++i > n) return true;
  return false;
}

/** Closes the socket if it is still open (a close already under way stays as it is). */
export function fermer(socket: WebSocket, code: number, raison = ""): void {
  if (socket.readyState === WebSocket.OPEN) socket.close(code, raison);
}

/** Loop of one client on a PTY; returns when the socket closes. */
export async function boucleWs(
  socket: WebSocket,
  term: Terminal,
  ctx: ContexteWs,
  tampon: Tampon,
): Promise<void> {
  const quota = await quotaOctets(ctx.rappel, term.uid);
  if (tampon.ferme !== null || socket.readyState !== WebSocket.OPEN)
    return abandonner(socket, tampon, term.uid, ctx);
  let fini = false;
  let derniereSonde = Date.now() / 1000;
  let averti = false;
  let sondeEnCours = false;
  let jetons = WS_INPUT_RATE_CAPACITY;
  let dernierRemplissage = performance.now() / 1000;
  let dernierRecu = performance.now() / 1000;

  const envoyer = (morceau: Buffer | string, binaire: boolean): void => {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(morceau, { binary: binaire }, () => {
      if (socket.bufferedAmount < SEUIL_BAS) term.pause(consommateur, false);
    });
    if (socket.bufferedAmount > SEUIL_HAUT) term.pause(consommateur, true);
  };

  const terminer = (code: number): void => {
    fini = true;
    term.detacher(consommateur);
    fermer(socket, code);
  };

  const consommateur: Consommateur = {
    donnees: (morceau) => {
      if (!fini) envoyer(morceau, true);
    },
    fin: () => {
      if (fini) return;
      envoyer(JSON.stringify({ type: "exit" }), false);
      terminer(1000);
    },
    remplace: () => {
      if (!fini) terminer(1000);
    },
  };

  const notifyQuota = (used: number, closed: boolean): void =>
    envoyer(JSON.stringify({ type: "quota", percent: Math.floor((used * 100) / quota), closed }), false);

  /** Quota check: at most every 20 s, measured outside the stream; a failed measurement leaves the shell open. */
  const sonderQuota = async (): Promise<void> => {
    if (quota <= 0 || sondeEnCours || fini) return;
    if (Date.now() / 1000 - derniereSonde < reglagesWs.intervalleQuotaS) return;
    derniereSonde = Date.now() / 1000;
    sondeEnCours = true;
    let utilise: number;
    try {
      utilise = await usageBac(term.uid, term.racine, quota);
    } catch (e) {
      warnThrottled("terminal: quota probe", redactedCause(e));
      return;
    } finally {
      sondeEnCours = false;
    }
    if (fini) return;
    if (utilise > quota) {
      notifyQuota(utilise, true);
      ctx.journal.info(
        `[PTY-WS] quota exceeded uid=${term.uid} (${(utilise / 1048576).toFixed(1)} MB > ` +
          `${(quota / 1048576).toFixed(1)} MB): PTY killed`,
      );
      fini = true;
      term.tuer();
      fermer(socket, 1000);
      return;
    }
    if (!averti && utilise > quota * WS_QUOTA_WARN_PCT) {
      averti = true;
      notifyQuota(utilise, false);
    }
  };

  /** Token bucket of input frames: 200 in a burst, 100 per second; beyond that, the frame is dropped. */
  const autoriser = (): boolean => {
    const t = performance.now() / 1000;
    jetons = Math.min(WS_INPUT_RATE_CAPACITY, jetons + (t - dernierRemplissage) * WS_INPUT_RATE_REFILL);
    dernierRemplissage = t;
    if (jetons >= 1) {
      jetons -= 1;
      return true;
    }
    return false;
  };

  const controle = (texte: string): void => {
    if (plusDePointsDeCode(texte, WS_MAX_CTRL_BYTES)) return;
    let obj: unknown;
    try {
      obj = JSON.parse(texte);
    } catch (e) {
      // a malformed control frame from the client is ignored
      if (!(e instanceof SyntaxError)) warnThrottled("terminal: reading a control frame", redactedCause(e));
      return;
    }
    if (!estDict(obj)) {
      const genre = Array.isArray(obj) ? "array" : obj === null ? "null" : typeof obj;
      ctx.journal.warn(`[PTY-WS] control frame is not a JSON object (${genre}): connection closed`);
      terminer(1000);
      return;
    }
    const trame = parseControlFrame(obj);
    if (trame?.op === "resize") term.redimensionner(...lireTaille(trame));
    else if (trame?.op === "ping") envoyer(JSON.stringify({ type: "pong" }), false);
  };

  const recevoir = (donnees: RawData, binaire: boolean): void => {
    if (fini) return;
    dernierRecu = performance.now() / 1000;
    void sonderQuota();
    if (binaire) {
      if (!autoriser()) return;
      try {
        term.ecrire(octets(donnees));
      } catch (e) {
        if (!(e instanceof Error && e.message === "terminal closed"))
          warnThrottled("terminal: writing a client frame to the PTY", redactedCause(e));
        terminer(1000);
      }
      return;
    }
    controle(octets(donnees).toString("utf-8"));
  };

  const tic = setInterval(() => {
    if (fini) return;
    if (performance.now() / 1000 - dernierRecu > reglagesWs.inactiviteS) {
      ctx.journal.info(`[PTY-WS] idle timeout uid=${term.uid} sid=${term.sid}`);
      terminer(1000);
      return;
    }
    void sonderQuota();
  }, reglagesWs.ticMs);
  tic.unref();
  const surArret = (): void => {
    if (!fini) terminer(1012);
  };
  ctx.arret?.addEventListener("abort", surArret, { once: true });

  await new Promise<void>((fin) => {
    socket.on("close", (code: number) => {
      fini = true;
      clearInterval(tic);
      ctx.arret?.removeEventListener("abort", surArret);
      term.detacher(consommateur);
      if (code === 4001) relaisExpire(term, ctx);
      fin();
    });
    tampon.liberer();
    envoyer(JSON.stringify({ type: "hello", fresh_shell: term.streamEpoch === 0 }), false);
    if (term.attacher(consommateur) < 0) return;
    for (const m of tampon.messages.splice(0)) recevoir(m.donnees, m.binaire);
    socket.on("message", recevoir);
    if (socket.isPaused) socket.resume();
    if (ctx.arret?.aborted) surArret();
  });
}

/** Expired session reported by the relay (4001): main revalidated and refused, all the account's PTYs are killed. */
function relaisExpire(term: Terminal, ctx: ContexteWs): void {
  ctx.journal.info(`[PTY-WS] expired session reported by the relay uid=${term.uid}`);
  ctx.terminaux.tuerDuCompte(term.uid);
}
