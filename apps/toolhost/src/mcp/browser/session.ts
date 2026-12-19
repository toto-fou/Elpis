// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/session.ts — `pw_session` : ouverture (garde de l'adresse ; quand un secret attaché couvre l'origine, session ordinaire ouverte pour lui avec le TLS de sa politique et un `http-auth` appliqué, liée à ce secret et reprise pour lui ensuite ; propriété posée par l'outil), arrêt, état, liste, nettoyage ; aucun identifiant n'est accepté ni retenu. */
import { estDict, integerFromText } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { randomBytes } from "node:crypto";

import { errPw, origineExacte, parseStartReply, pwOwner, recordPwSessionOwner } from "@elpis/browser";
import type { ContexteAppel } from "@elpis/mcp-tools";

import type { SecretApplicable } from "../../rappel";
import { listeDesSessions, ouvrirAppel, refusUrlAppel } from "./appel";
import type { Appel, ServicesBrowser } from "./appel";
import { lier, oublier, oublierProprietaire, sessionDuSecret } from "./liaisons";
import { dureeLiaisonMs, lierAuRelais, oublierAuRelais } from "./bac";
import { applicables, HORS_APPLICATION, refusSecret, resolutionDifferee, SANS_IDENTIFIANT } from "./secrets";
import { bestEffortQuiet } from "../../best-effort";
import { keepState, savedState, STATE_DAYS } from "./saved-states";
import type { pwSessionArgumentsSchema } from "./browser-arguments-schema";
import type { z } from "zod";

type SessionArgs = z.output<typeof pwSessionArgumentsSchema>;

/** Secret qui ouvre la session : désigné (`secret=`), sinon le seul attaché qui couvre l'origine (sans valeur). */
interface SecretDeSession {
  readonly secret: SecretApplicable;
  readonly origine: string;
}

/** Erreurs du service pour une session qui n'existe plus. */
export const SESSION_DISPARUE = new Set(["session_not_found", "session_expired"]);

/** `viewport="LxH"` → `{width, height}`, `null` si illisible. */
function fenetre(viewport: string): Dict | null {
  const v = viewport.toLowerCase();
  const i = v.indexOf("x");
  const width = i < 0 ? undefined : integerFromText(v.slice(0, i));
  const height = i < 0 ? undefined : integerFromText(v.slice(i + 1));
  return width === undefined || height === undefined ? null : { width, height };
}

/** Secret de la session à ouvrir sur `url` : `secret=` contrôlé par le core, sinon le seul secret attaché qui couvre l'origine (plusieurs : `secret_ambiguous`) ; `null` : session ordinaire ; un `http-auth` sans nom d'utilisateur est refusé avant toute résolution. */
async function secretDeSession(
  s: ServicesBrowser,
  url: string,
  demande: string,
): Promise<{ refus: Dict } | { choix: SecretDeSession | null; avis?: string }> {
  const nom = demande.trim() || null;
  const origine = origineExacte(url);
  if (!origine)
    return nom === null
      ? { choix: null }
      : { refus: refusSecret("secret_scope_mismatch", "Secrets apply to http(s) origins only.") };
  const port = s.secrets ?? null;
  const r = await applicables(port, origine, nom);
  if (r === null) return { choix: null };
  if ("refus" in r) {
    if (nom !== null || r.refus["error"] !== "secret_unavailable") return r;
    return {
      choix: null,
      avis: "The vault did not answer: this session was not opened for a secret, pw_login cannot be used in it.",
    };
  }
  if (r.valeur.length > 1)
    return {
      refus: refusSecret(
        "secret_ambiguous",
        `Several attached secrets apply to ${origine}: ${r.valeur.map((x) => x.name).join(", ")}.`,
        `Start again with secret="<name>", one of: ${r.valeur.map((x) => x.name).join(", ")}.`,
      ),
    };
  const choisi = r.valeur[0];
  if (choisi === undefined) return { choix: null };
  if (choisi.kind === "http-auth" && !choisi.username)
    return {
      refus: refusSecret("secret_username_required", SANS_IDENTIFIANT(choisi.name), FIX_IDENTIFIANT),
    };
  return { choix: { secret: choisi, origine } };
}

const FIX_IDENTIFIANT =
  "Ask the user to add the user name of this secret in Settings › Secrets, then start again; never ask for it or for a password in the chat.";

/** Note jointe à une session ouverte pour un secret `web-login`. */
const noteConnexion = (nom: string): string =>
  `Session opened for secret '${nom}' (TLS of its policy): call pw_login(session_id, secret="${nom}") on its login page; every other tool works as usual.`;

/** Options fixées à la création du contexte : sans effet sur une session reprise. */
function optionsDeCreation(a: SessionArgs): string[] {
  const noms = [
    "record_har",
    "trace",
    "record_video",
    "device",
    "viewport",
    "locale",
    "timezone",
    "color_scheme",
  ] as const;
  return [...noms.filter((k) => a[k]), ...(typeof a.touch === "boolean" ? ["touch"] : [])];
}

/** Session déjà ouverte par ce propriétaire pour le même secret, la même origine et le même TLS : l'adresse s'y ouvre (ni nouvelle session, ni usage du secret) ; `null` s'il n'y en a pas ou si elle n'existe plus ; avec des options de création, une liste des sessions illisible ou incomplète ne prouve pas son absence : refus, rien d'ouvert. */
async function reprendreSession(
  client: Appel["client"],
  choix: SecretDeSession,
  url: string,
  sansEffet: string[],
): Promise<Dict | null> {
  const sid = sessionDuSecret(client.owner, choix.secret.name, choix.origine, choix.secret.tls);
  if (sid === null) return null;
  if (sansEffet.length) {
    const vivantes = await client.req("GET", "/sessions");
    if (estDict(vivantes) && vivantes["ok"] === false) return vivantes;
    const liste = listeDesSessions(vivantes);
    if (liste?.sessions.some((x) => x.fields.session_id === sid))
      return errPw("session_options_need_new_session", "", {
        message: `The session already open for secret '${choix.secret.name}' is reused (one per secret): ${sansEffet.join(", ")} can only be set when a session is created, so they were NOT applied and nothing was opened.`,
        fix: `Close that session first (pw_session action='stop', session_id='${sid}') and start again with these options, or drop ${sansEffet.join(", ")} to open the url in a new tab of the existing session.`,
      });
    if (liste === null || !liste.complete)
      return errPw("invalid_response", "", {
        message: `The list of open browser sessions could not be read whole, so whether the session opened for secret '${choix.secret.name}' is still open is unknown: nothing was opened and ${sansEffet.join(", ")} were not applied.`,
        fix: `Retry; if this comes back, close that session first (pw_session action='stop', session_id='${sid}') and start again with these options.`,
      });
  }
  const r = await client.req("POST", "/action", { json: { session_id: sid, type: "goto", url } });
  if (estDict(r) && typeof r["error"] === "string" && SESSION_DISPARUE.has(r["error"])) {
    oublier(client.owner, sid);
    return null;
  }
  return {
    ...(estDict(r) ? r : {}),
    status: estDict(r) && r["ok"] === false ? r["status"] : "reused",
    session_id: sid,
    reused: true,
    tls: choix.secret.tls,
    secret: choix.secret.name,
    reuse_note: `The session already open for secret '${choix.secret.name}' was reused (one session per secret).`,
    ...(choix.secret.kind === "web-login" ? { secret_note: noteConnexion(choix.secret.name) } : {}),
  };
}

/** `start` : url exigée et autorisée, session ouverte pour le secret attaché qui couvre l'origine (TLS de sa politique ; `http-auth` appliqué au contexte, sans HAR ni trace), groupe du compte joint pour le quota d'un enfant isolé, propriété de la session posée. */
async function demarrer(
  a: SessionArgs,
  s: ServicesBrowser,
  appel: Awaited<ReturnType<typeof ouvrirAppel>>,
): Promise<unknown> {
  if (appel.refus !== null) return appel.refus;
  const { client, username, portee } = appel.appel;
  const url = a.url;
  if (!(url || "").trim())
    return errPw("url_required", "", {
      message: "pw_session(action='start') requires url= — starting IS the navigation.",
      fix: "call pw_session(action='start', url='https://…'). An already-open session is reused and the url opens in a NEW TAB (pw_page action='tabs'/'tab_switch'). On a session you already have, pw_act(action='goto', url='https://…') navigates the current tab.",
    });
  const bloque = await refusUrlAppel(appel.appel, url);
  if (bloque !== null) return bloque;
  const state = a.load_state_id ? savedState(username, client.owner, a.load_state_id) : null;
  if (a.load_state_id && state === null)
    return errPw("state_not_found", "", {
      message: `No saved state '${a.load_state_id}' can be loaded for this account: nothing was opened.`,
      fix: `Pass the state_id that save_state returned (a state is kept ${STATE_DAYS} days), or start without load_state_id.`,
    });
  const coffre = await secretDeSession(s, url, a.secret);
  if ("refus" in coffre) return coffre.refus;
  const choix = coffre.choix;
  if (choix && (a.record_har || a.trace))
    return errPw("recording_with_credentials", "", {
      message: `Secret '${choix.secret.name}' is used in this session: a HAR or a trace would keep its session in clear.`,
      fix: "Start again without record_har and trace.",
    });
  if (choix !== null) {
    const reprise = await reprendreSession(client, choix, url, optionsDeCreation(a));
    if (reprise !== null) return reprise;
  }
  const tls = choix?.secret.tls ?? "strict";
  // Le secret est lié au relais de l'hôte (origines déchiffrées, défis 401 résolus par lui) ; la valeur n'entre jamais dans le bac.
  // http-auth : la liaison ne sert que la session ouverte ici (clé posée par le service sur ses seules requêtes), le temps de son activité.
  let relais: { compte: string; ids: string[] } | undefined;
  let liaisonService: { key: string; origins: string[] } | null = null;
  if (choix !== null) {
    const origines = choix.secret.origins.length ? choix.secret.origins : [choix.origine];
    const differee =
      choix.secret.kind === "http-auth"
        ? resolutionDifferee(s.secrets ?? null, "http-auth", choix.origine, choix.secret.name)
        : async () => null;
    if (differee === null) return HORS_APPLICATION;
    const id = `${choix.secret.kind}-${randomBytes(8).toString("hex")}`;
    const cle = choix.secret.kind === "http-auth" ? randomBytes(24).toString("hex") : null;
    if (
      !lierAuRelais(username, {
        id,
        nom: choix.secret.name,
        kind: choix.secret.kind,
        origines,
        tls,
        substitut: null,
        cle,
        dureeMs: dureeLiaisonMs(),
        resoudre: differee,
      })
    )
      return errPw("browser_sandbox_unavailable", "", {
        message: "The secret relay of your sandbox browser is not running.",
        fix: "Retry pw_session(action='start', ...).",
      });
    relais = { compte: username, ids: [id] };
    if (cle !== null) liaisonService = { key: cle, origins: [...origines] };
  }
  const corps: Dict = {
    url,
    record_har: a.record_har,
    owner: client.owner,
    ...(state === null ? {} : { storage_state: state }),
  };
  if (choix !== null) {
    corps["tls"] = tls;
    if (liaisonService !== null) corps["relay_binding"] = liaisonService;
  }
  if (a.device) corps["device"] = a.device;
  if (a.viewport) {
    const f = fenetre(a.viewport);
    if (f !== null) corps["viewport"] = f;
  }
  for (const k of ["locale", "timezone", "color_scheme"] as const) if (a[k]) corps[k] = a[k];
  if (portee === "isolee") corps["group"] = pwOwner(username);
  if (a.touch !== null) corps["touch"] = a.touch;
  for (const k of ["isolated", "trace", "record_video"] as const)
    if (a[k] && !(k === "isolated" && portee === "compte-delegue")) corps[k] = true;
  const depart = parseStartReply(await client.req("POST", "/start", { json: corps }));
  if (depart === null) {
    if (relais) oublierAuRelais(relais.compte, relais.ids);
    return errPw("invalid_response", "", {
      message: "The browser service's reply to start could not be read, so no session was recorded for you.",
      fix: "Retry pw_session(action='start', ...).",
    });
  }
  const resultat = depart.raw;
  const sid = depart.fields.session_id || depart.fields.sid;
  const ouverte = !depart.fields.error && depart.fields.ok !== false;
  if (sid && username && ouverte)
    await bestEffortQuiet("browser: recording the session owner", () => recordPwSessionOwner(sid, username));
  if (choix !== null && ouverte && sid) {
    lier(client.owner, sid, {
      secret: choix.secret.name,
      kind: choix.secret.kind,
      origines: choix.secret.origins.length ? choix.secret.origins : [choix.origine],
      tls,
      sousAgents: choix.secret.subagents,
      ...(relais ? { relais } : {}),
    });
    resultat["secret"] = choix.secret.name;
    if (choix.secret.kind === "web-login") resultat["secret_note"] = noteConnexion(choix.secret.name);
  }
  if (coffre.avis && ouverte) resultat["secret_warning"] = coffre.avis;
  if (relais && !(choix !== null && ouverte && sid)) oublierAuRelais(relais.compte, relais.ids);
  return resultat;
}

/** Un enfant sur la session du compte ne la ferme pas : `stop` et `cleanup` fermeraient le navigateur de l'utilisateur. */
function refusFermetureCompte(action: string): Dict {
  return errPw("user_session_protected", "", {
    message: `pw_session(action='${action}') is not available to a sub-agent working in the user's own browser session: it would close the user's browser.`,
    fix: "Leave the session open: the harness does not close it either. Return your report.",
  });
}

/** `pw_session` : `start` ne vérifie pas `session_id` (il retrouve l'instance du propriétaire), les autres actions si. */
export function pwSession(s: ServicesBrowser) {
  return async (a: SessionArgs, ctx: ContexteAppel): Promise<unknown> => {
    const action = a.action;
    const appel = await ouvrirAppel(ctx, s, action === "start" ? null : a.session_id);
    if (action === "start") return demarrer(a, s, appel);
    if (appel.refus !== null) return appel.refus;
    const { client } = appel.appel;
    if (
      appel.appel.portee === "compte-delegue" &&
      (action === "stop" || action === "cleanup" || action === "cleanup_own")
    )
      return refusFermetureCompte(action);
    const sid = a.session_id;
    if (action === "stop") oublier(client.owner, sid);
    if (action === "stop" || action === "trace_export")
      return client.req("POST", `/${action}`, { json: { session_id: sid } });
    if (action === "save_state") {
      const r = await client.req("POST", "/save_state", { json: { session_id: sid }, whole: true });
      if (estDict(r) && r["ok"] === false) return r;
      // Nothing of that reply goes to the model: it holds the cookies of the session.
      if (estDict(r) && estDict(r["state"]) && keepState(appel.appel.username, client.owner, sid, r["state"]))
        return { status: "saved", state_id: sid };
      return errPw("state_not_saved", "", {
        message: "The cookies and storage of this session could not be saved on the server.",
        fix: "Retry once; if it fails again, tell the user to ask their administrator.",
      });
    }
    if (action === "list") {
      const r = await client.req("GET", "/sessions");
      const f = a.url_filter.toLowerCase();
      const liste = f ? listeDesSessions(r) : null;
      if (liste === null || !estDict(r)) return r;
      const retenues = liste.sessions
        .filter(({ fields }) => [fields.url, fields.origin ?? ""].some((t) => t.toLowerCase().includes(f)))
        .map((s) => s.raw);
      // A session that does not read is left out: `complete: false` says the list may lack it.
      return {
        ...r,
        sessions: retenues,
        filtered_count: retenues.length,
        ...(liste.complete ? {} : { complete: false }),
      };
    }
    if (action === "cleanup" || (action === "cleanup_own" && appel.appel.portee === "isolee"))
      oublierProprietaire(client.owner);
    if (action === "cleanup") return client.req("POST", "/cleanup");
    if (action === "cleanup_own")
      return appel.appel.portee === "isolee"
        ? client.req("POST", "/cleanup")
        : errPw("not_a_subagent", "", {
            message:
              "pw_session(action='cleanup_own') closes the private sessions of a sub-agent: it is reserved to the harness.",
            fix: "use action='cleanup' to close your own sessions.",
          });
    if (action === "health") return client.req("GET", "/health");
    return errPw(
      `unknown action ${JSON.stringify(action)}`,
      "use: start|stop|save_state|list|cleanup|health",
    );
  };
}
