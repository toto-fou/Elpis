// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-security.ts — console: session revocation, HTTPS mode and listening. */
import {
  dureeMaxSession,
  estLocalDirect,
  leverMinSession,
  ligneUtilisateur,
  revokeEveryAccess,
} from "@elpis/auth";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { SERVICE_ACCOUNT_MODES, schemaListenBody, schemaHttpsBody } from "@elpis/contracts";
import { HttpError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  configFile,
  configFileOf,
  httpsEnabled,
  httpsPorts,
  readConfigJson,
  sousVerrouConfigJson,
  writeConfigJson,
} from "@elpis/config";
import type { Base } from "@elpis/db";
import { intParam, parseBody, parseParams } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import { auditerRequete as auditer } from "../audit-log/auditer";
import { readConfigToRewrite } from "../ops/config-file";
import { diffConfig } from "./config-diff";
import { modifierConfigJson } from "./config-sous-verrou";
import {
  caddyEcoute,
  certificateOf,
  hoteDEcoute,
  hotePublicDe,
  modeEcoute,
  redemarrerApp,
  sectionDict,
  urlsHttps,
} from "./securite";
import type { PortCycleVie } from "./securite";
import { reportRevocationFailure, revokeAccountAccess } from "../accounts/access-revocation";
import { reglagesAuthDepuis } from "../identity/reglages";
import type { Journal } from "../journal";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import type { CoreModule } from "../core-module";
import { portCycleVie } from "../ops/redemarrage";

interface AdminSecurityDependencies {
  readonly base: Base;
  readonly auth: DependancesAuth & DependancesJetons;
  readonly journal: Journal;
  readonly revoquer: (uid: number | null) => Promise<unknown>;
  /** Broadcast to all processes (maintenance window before a restart). */
  readonly diffuser: (message: Dict) => Promise<unknown>;
  readonly cycleVie?: PortCycleVie;
  /** TCP probe of a Caddy front-end port (tests). */
  readonly sonderPort?: (port: number) => Promise<boolean>;
  /** Certificate of the front end (tests). */
  readonly certificate?: typeof certificateOf;
}

const SESSIONS_REVOKED_GRANTS_KEPT =
  "Sessions revoked, but the account's authorized apps could not be: try again.";
const LOCAL_LISTEN_REFUSAL =
  "Switching to local listening from the network would cut off your access: do it from the server " +
  "(http://127.0.0.1:8002/admin) or with ./elpis configure --listen local.";
/** `ELPIS_COMPTES` set by the systemd units (separate accounts, chosen or fallback single account), `null` outside units or if unknown. */
function accountMode(): string | null {
  const mode = (process.env["ELPIS_COMPTES"] ?? "").trim();
  return (SERVICE_ACCOUNT_MODES as readonly string[]).includes(mode) ? mode : null;
}

const route = routesOf(["admin"], "admin");

function isLocalClient(request: FastifyRequest): boolean {
  try {
    return estLocalDirect(request.socket.remoteAddress, request.headers);
  } catch (e) {
    warnThrottled("[admin] local client check failed, refusing", e);
    return false;
  }
}

export function createAdminSecurityFamily(deps: AdminSecurityDependencies): Famille {
  const { base, auth } = deps;
  const now = (): number => (auth.maintenant ? auth.maintenant() : Date.now() / 1000);
  const probe = deps.sonderPort ?? ((port: number) => caddyEcoute(port));
  const restart = {
    journal: deps.journal,
    diffuser: deps.diffuser,
    cycleVie: deps.cycleVie,
    maintenant: now,
  };

  async function publishRevocation(uid: number | null): Promise<void> {
    try {
      await deps.revoquer(uid);
    } catch (e) {
      deps.journal.error({ err: e }, "[security] session_revoked publish failed");
    }
  }

  async function sessions(): Promise<Dict> {
    const sess = configFile().security.session;
    const revoked: Dict[] = [];
    try {
      const rows = await base.valeurs<[unknown, unknown, unknown]>(
        "SELECT id, username, session_min_ts FROM users WHERE session_min_ts IS NOT NULL AND session_min_ts > ? " +
          "ORDER BY session_min_ts DESC LIMIT 200",
        [now() - dureeMaxSession(auth.config())],
      );
      for (const [id, name, ts] of rows)
        revoked.push({
          user_id: Number(id),
          username: String(name),
          session_min_ts: Number(ts),
        });
    } catch (e) {
      deps.journal.warn(`admin_security_sessions_overview: ${e instanceof Error ? e.message : String(e)}`);
    }
    return {
      session_cfg: {
        max_age_sec: sess.max_age_sec,
        idle_timeout_sec: sess.idle_timeout_sec,
        cookie_name: sess.cookie_name,
        same_site: sess.same_site,
        https_only: sess.https_only,
        global_min_ts: sess.global_min_ts,
      },
      revoked_users: revoked,
    };
  }

  async function revokeAll(req: FastifyRequest): Promise<Dict> {
    const operator = requestAccountId(req);
    const t = now();
    await modifierConfigJson((cfg) => {
      sectionDict(sectionDict(cfg, "security"), "session")["global_min_ts"] = t;
    });
    deps.journal.warn(
      `[security] global session revocation issued by uid=${operator}, new global_min_ts=${String(t)}`,
    );
    auditer(req, "admin.security.sessions.revoke_all", { global_min_ts: t });
    await publishRevocation(null);
    await revokeEveryAccess(base);
    return { ok: true, global_min_ts: t };
  }

  async function revokeAccount(req: FastifyRequest): Promise<Dict> {
    const operator = requestAccountId(req);
    const target = parseParams(req, { path: { user_id: intParam() } }).path.user_id;
    const t = now();
    try {
      const u = await ligneUtilisateur(base, target);
      if (!u) throw new HttpError(404, "User not found");
      await leverMinSession(base, target, t);
      await publishRevocation(target);
      const cut = await revokeAccountAccess(auth, target);
      const tokens = cut.revoked ? cut.tokens : cut.failure.tokens;
      const grants = cut.revoked ? cut.grants : null;
      deps.journal.warn(
        `[security] per-user session revocation: uid=${target} revoked by uid=${operator} (tokens=${String(tokens)}, ` +
          `oauth=${String(grants)})`,
      );
      auditer(req, "admin.security.sessions.revoke_user", {
        target_user_id: target,
        session_min_ts: t,
        tokens_revoked: tokens,
        oauth_revoked: grants,
      });
      if (!cut.revoked) {
        reportRevocationFailure(req, deps.journal, "session_revoke", cut.failure);
        throw new HttpError(503, SESSIONS_REVOKED_GRANTS_KEPT);
      }
      return { ok: true, user_id: target, session_min_ts: t, username: u.username };
    } catch (e) {
      if (e instanceof HttpError) throw e;
      deps.journal.error({ err: e }, "revoke-user failed");
      throw new HttpError(500, "Revocation failed");
    }
  }

  async function httpsStatus(req: FastifyRequest): Promise<Dict> {
    const ports = httpsPorts();
    const active = httpsEnabled();
    const proto = req.headers["x-forwarded-proto"];
    let scheme = (((Array.isArray(proto) ? proto[0] : proto) ?? "").split(",")[0] ?? "").trim().toLowerCase();
    if (scheme !== "http" && scheme !== "https") scheme = (req.protocol || "http").toLowerCase();
    return {
      enabled: active,
      ports,
      caddy: {
        main: await probe(ports.main),
        admin: await probe(ports.admin),
      },
      current_scheme: scheme,
      urls: urlsHttps(hotePublicDe(req), active, ports),
      listen: modeEcoute(readConfigJson()),
      client_local: isLocalClient(req),
      ...(accountMode() === null ? {} : { service_accounts: accountMode() }),
      certificate: active ? (deps.certificate ?? certificateOf)() : undefined,
    };
  }

  async function toggleHttps(req: FastifyRequest): Promise<Dict> {
    const operator = requestAccountId(req);
    const { enabled: active } = parseBody(req, schemaHttpsBody);
    const previous = httpsEnabled();
    const ports = httpsPorts();
    if (active) {
      const closed: number[] = [];
      for (const p of [ports.main, ports.admin]) if (!(await probe(p))) closed.push(p);
      if (closed.length)
        throw new HttpError(
          409,
          `Caddy is not listening on port(s) ${closed.map((p) => `:${p}`).join(", ")} — install/start the ` +
            "reverse proxy (deploy/caddy/install_caddy.sh) before enabling HTTPS.",
        );
    }
    const host = await sousVerrouConfigJson(() => {
      const cfg = readConfigToRewrite();
      const auth = reglagesAuthDepuis(cfg["auth"]);
      if (!active && [...auth.providers, ...auth.invalides].some((p) => p.enabled))
        throw new HttpError(
          409,
          "Disable the OpenID Connect SSO providers first: without https, passwords would travel in clear text.",
        );
      const sec = sectionDict(cfg, "security");
      const https = sectionDict(sec, "https");
      https["enabled"] = active;
      for (const [key, fallback] of [
        ["main_port", 443],
        ["admin_port", 8443],
      ] as const)
        if (!Object.hasOwn(https, key)) https[key] = fallback;
      const sess = sectionDict(sec, "session");
      sess["https_only"] = active;
      if (!active && configFileOf(cfg).security.session.same_site === "none") sess["same_site"] = "lax";
      writeConfigJson(cfg);
      return hoteDEcoute(cfg);
    });
    deps.journal.warn(
      `[security] HTTPS mode ${active ? "ENABLED" : "DISABLED"} by uid=${operator} (binds ${host}, cookie https_only=${active ? "True" : "False"})`,
    );
    auditer(req, "admin.security.https", {
      ...diffConfig(
        { security: { https: { enabled: previous } } },
        { security: { https: { enabled: active } } },
      ),
    });
    const ok = await redemarrerApp(restart, active ? "https_on" : "https_off");
    return { ok, enabled: active, urls: urlsHttps(hotePublicDe(req), active, ports), main_restarted: ok };
  }

  async function changeListen(req: FastifyRequest): Promise<Dict> {
    const operator = requestAccountId(req);
    const { listen } = parseBody(req, schemaListenBody);
    let previous = "";
    const host = await sousVerrouConfigJson(() => {
      const cfg = readConfigToRewrite();
      const sec = sectionDict(cfg, "security");
      previous = modeEcoute(cfg);
      if (configFileOf(cfg).security.https.enabled !== false)
        throw new HttpError(409, "HTTPS is on: the application already listens locally behind Caddy.");
      if (listen === "local" && !isLocalClient(req)) throw new HttpError(409, LOCAL_LISTEN_REFUSAL);
      sec["listen"] = listen;
      writeConfigJson(cfg);
      return hoteDEcoute(cfg);
    });
    deps.journal.warn(`[security] listen=${listen} by uid=${operator} (binds ${host})`);
    auditer(req, "admin.security.listen", {
      ...diffConfig({ security: { listen: previous } }, { security: { listen } }),
    });
    const ok = await redemarrerApp(restart, listen === "lan" ? "listen_lan" : "listen_local");
    return { ok, listen, main_restarted: ok };
  }

  return {
    nom: "admin-securite",
    routes: [
      route("GET", "/api/admin/security/sessions", sessions),
      route("POST", "/api/admin/security/sessions/revoke-all", revokeAll),
      route("POST", "/api/admin/security/sessions/revoke-user/:user_id", revokeAccount),
      route("GET", "/api/admin/security/https", httpsStatus),
      route("POST", "/api/admin/security/https", toggleHttps),
      route("POST", "/api/admin/security/listen", changeListen),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-security",
  routes: (ctx) =>
    createAdminSecurityFamily({
      base: ctx.base,
      auth: ctx.auth,
      journal: ctx.journal.child({ domaine: "admin" }),
      revoquer: (uid) => ctx.events.revoquer(uid),
      diffuser: (message) => ctx.events.diffuserPartout(message),
      cycleVie: portCycleVie(ctx.cycle, ctx.journal.child({ domaine: "admin" }), ctx.events.versMain),
    }),
};
