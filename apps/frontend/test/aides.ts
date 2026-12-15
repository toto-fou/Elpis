// SPDX-License-Identifier: MIT
/** apps/frontend/test/aides.ts — faux `fetch` pilotable et réponses JSON pour les tests de session et de HTTP. */
import { nextTick } from "vue";

import { SessionManager } from "../src/features/auth/session";
import { HttpClient } from "../src/platform/http/client";
import type { SessionAccount } from "../src/features/auth/session";

export const COMPTE_A: SessionAccount = {
  id: 1,
  username: "alice",
  is_admin: false,
  role: "user",
  avatar: null,
};
export const COMPTE_B: SessionAccount = {
  id: 2,
  username: "bob",
  is_admin: true,
  role: "admin",
  avatar: null,
};

/** Vraie session : ouverte pour `COMPTE_A`, ou sans compte (déconnexion) quand `ouverte` est faux. */
export function sessionDeTest(ouverte = true): SessionManager {
  const s = new SessionManager();
  if (ouverte) s.open(COMPTE_A);
  else s.noteSignedOut();
  return s;
}

type ReponseFausse = Response | Error | ((url: string, init: RequestInit | undefined) => Response | Error);

/**
 * `ClientHttp` sur un faux `fetch` : `reponses` associe `"METHODE /chemin"` ou `"/chemin"` (requête sans sa query, toute méthode) à une réponse,
 * une erreur (rejet réseau), une fonction ou une liste servie dans l'ordre (la dernière se répète). Route absente : 404 et trace dans `sansReponse`.
 */
export function faireClient(
  reponses: Record<string, ReponseFausse | readonly ReponseFausse[]>,
  session: SessionManager = sessionDeTest(),
) {
  const appels: { url: string; init: RequestInit | undefined }[] = [];
  const sansReponse: string[] = [];
  const rangs = new Map<string, number>();
  const fetch = (url: string, init?: RequestInit): Promise<Response> => {
    appels.push({ url, init });
    const chemin = url.split(/[?#]/)[0] ?? url;
    const cle = [`${init?.method ?? "GET"} ${url}`, `${init?.method ?? "GET"} ${chemin}`, url, chemin].find(
      (k) => k in reponses,
    );
    if (cle === undefined) {
      sansReponse.push(`${init?.method ?? "GET"} ${url}`);
      return Promise.resolve(json({ detail: "route non prévue par le test" }, 404));
    }
    const prevu = reponses[cle] as ReponseFausse | readonly ReponseFausse[];
    let rep: ReponseFausse;
    if (Array.isArray(prevu)) {
      const i = rangs.get(cle) ?? 0;
      rangs.set(cle, i + 1);
      rep = (prevu as readonly ReponseFausse[])[Math.min(i, prevu.length - 1)] as ReponseFausse;
    } else rep = prevu as ReponseFausse;
    const r = typeof rep === "function" ? rep(url, init) : rep;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r.clone());
  };
  return { http: new HttpClient(session, fetch), session, appels, sansReponse };
}

/** `ClientHttp` sur une fonction qui rend la réponse, ou `null` pour une coupure réseau (anciens faux `fetchAuth` des tests). */
export function clientSurFetch(
  f: (url: string, init?: RequestInit) => Promise<Response | null> | Response | null,
  session: SessionManager = sessionDeTest(),
): HttpClient {
  return new HttpClient(session, async (url, init) => {
    const r = await f(url, init);
    if (r === null) throw new TypeError("Failed to fetch");
    return r;
  });
}

/** Laisse passer les rendus en attente, une macrotâche et le rendu qui suit. */
export async function vider(): Promise<void> {
  for (let i = 0; i < 6; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
}

export function json(corps: unknown, statut = 200): Response {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { "content-type": "application/json" },
  });
}

export function texte(corps: string, statut: number): Response {
  return new Response(corps, { status: statut, headers: { "content-type": "text/plain; charset=utf-8" } });
}

interface Attente {
  readonly url: string;
  readonly init: RequestInit | undefined;
  repondre(r: Response): void;
  echouer(e: unknown): void;
}

/** `fetch` dont chaque appel attend qu'on le résolve à la main (réponses tardives, concurrentes). */
export function fetchManuel() {
  const appels: Attente[] = [];
  const fetch = (url: string, init?: RequestInit): Promise<Response> =>
    new Promise<Response>((repondre, echouer) => {
      appels.push({ url, init, repondre, echouer });
    });
  return { fetch, appels };
}

export function abandon(): Error {
  const e = new Error("aborted");
  e.name = "AbortError";
  return e;
}

/** Réponse de `GET /api/sandbox/me` conforme au contrat (`schemaReponseBacMoi`), conteneur actif par défaut. */
export function bacMoi(
  container: Record<string, unknown> = { exists: true, running: true, container_name: "elpis-sb-alice" },
) {
  return {
    user_mode: "docker",
    effective_mode: "docker",
    force_admin: false,
    image: "elpis/sandbox:test",
    limits: { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 },
    idle_kill_hours: 24,
    image_status: { status: "loaded", image: "elpis/sandbox:test", archive_path: null, progress_msg: "" },
    network_profile_id: "isolated",
    network_profiles: [
      {
        id: "isolated",
        name: "Isolé",
        mode: "none",
        ips: [],
        description: "",
        domains: [],
        ports: [],
        dns: [],
      },
    ],
    network_profile_locked: false,
    daemon_ok: true,
    daemon_info: "",
    container,
  };
}

/** Session de terminal conforme au contrat (`schemaSessionTerminal`). */
export function sessionTerminal(id: string, name: string) {
  return { id, uid: 1, tid: null, name, created_at: 1_760_000_000, last_connected_at: 1_760_000_000 };
}
