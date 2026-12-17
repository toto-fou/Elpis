// SPDX-License-Identifier: MIT
/** apps/core/src/desktop/routes.ts — `/api/desktop/*`, `/agent`, `/agent.ps1`: the account's desktop targets and active target, the desktop agent's archive, its installers and the local CA. */
import { stat } from "node:fs/promises";

import { getUser, getUsernameById } from "@elpis/auth";
import { HttpError, isErrno } from "@elpis/common";
import { config, configView, getDesktopTargets } from "@elpis/config";
import { activeDesktopTargetBodySchema } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { parseBody, reponseFichier } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { urlDeBase } from "../accounts/aides";
import { utilisateur } from "../accounts/routes";
import {
  agentArchive,
  allowedTargets,
  ancresDeLaBase,
  fermerAgentsBureau,
  getActiveTarget,
  installerAncres,
  installerComptesBureau,
  installerPrimitivesBureau,
  installPs1,
  installSh,
  PRIMITIVES_AGENT,
  rechargerCibles,
  setActiveTarget,
} from "../bureau";
import type { CoreModule } from "../core-module";
import { journal } from "../journal";
import type { DefinitionRoute, Famille, Traitement } from "../routes";

const log = journal("desktop");
const CADDY_CA_FILE = "/etc/caddy/elpis-pki/ca.crt";
/** `security.https.ca_file`, a key of config.json outside the typed view. */
const caFileSchema = z.object({ security: z.object({ https: z.object({ ca_file: z.string() }) }) });

interface DesktopRoutesDeps {
  readonly base: Base;
}

/** The session's account name, else the stored one, else `user_<id>`. */
async function accountName(base: Base, req: FastifyRequest): Promise<string> {
  const uid = utilisateur(req);
  return req.utilisateur?.username || (await getUsernameById(base, uid)) || `user_${uid}`;
}

/** Local CA path: `ELPIS_CA_FILE`, else `security.https.ca_file`, else Caddy's. */
function caPath(): string {
  const fromEnv = process.env["ELPIS_CA_FILE"];
  const configured = fromEnv || (caFileSchema.safeParse(configView()).data?.security.https.ca_file ?? "");
  return configured.trim() || CADDY_CA_FILE;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (e) {
    if (isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR")) return false;
    throw e;
  }
}

function route(
  method: "GET" | "POST",
  path: string,
  access: "session" | "public",
  handle: Traitement,
): DefinitionRoute {
  return { methode: method, chemin: path, processus: ["main"], acces: access, traiter: handle };
}

export function createDesktopRoutes(deps: DesktopRoutesDeps): Famille {
  const { base } = deps;

  const targets = async (req: FastifyRequest): Promise<unknown> => {
    const username = await accountName(base, req);
    rechargerCibles();
    const allowed = (await allowedTargets(getDesktopTargets(false), username)).map((t) => ({
      name: t.name,
      os: t.os,
      default: t.default,
    }));
    return { targets: allowed, count: allowed.length };
  };

  const activeTarget = async (req: FastifyRequest): Promise<unknown> => ({
    target: await getActiveTarget(await accountName(base, req)),
  });

  const setTarget = async (req: FastifyRequest): Promise<unknown> => {
    const username = await accountName(base, req);
    const target = parseBody(req, activeDesktopTargetBodySchema).target.trim();
    if (target && !(await allowedTargets(getDesktopTargets(true), username)).some((t) => t.name === target))
      throw new HttpError(400, `unknown target: ${target}`);
    await setActiveTarget(username, target);
    return { ok: true, target };
  };

  const agentBundle = async (_req: FastifyRequest, rep: FastifyReply): Promise<unknown> => {
    const zip = await agentArchive(config.PROJECT_ROOT);
    if (zip === null) throw new HttpError(404, "desktop-agent sources not found on server");
    return rep
      .header("content-disposition", 'attachment; filename="desktop-agent.zip"')
      .type("application/zip")
      .send(zip);
  };

  const shellInstaller = async (req: FastifyRequest, rep: FastifyReply): Promise<unknown> =>
    rep.type("text/x-shellscript; charset=utf-8").send(installSh(urlDeBase(req)));

  const powershellInstaller = async (req: FastifyRequest, rep: FastifyReply): Promise<unknown> => {
    const script = installPs1(urlDeBase(req));
    if (/\P{ASCII}/u.test(script)) log.warn("[desktop] install.ps1 holds non-ASCII characters");
    return rep.type("text/plain; charset=utf-8").send(script);
  };

  /** The HTTPS front end's CA, second source of the agent installers when `:80` does not serve it. */
  const localCa = async (req: FastifyRequest, rep: FastifyReply): Promise<unknown> => {
    const path = caPath();
    if (!(await isFile(path))) throw new HttpError(404, "No local CA (HTTPS is not deployed on this instance).");
    return reponseFichier(req, rep, path, { mediaType: "application/x-pem-file", filename: "ca.crt" });
  };

  return {
    nom: "desktop",
    routes: [
      route("GET", "/api/desktop/targets", "session", targets),
      route("GET", "/api/desktop/active-target", "session", activeTarget),
      route("POST", "/api/desktop/active-target", "session", setTarget),
      route("GET", "/api/desktop/agent-bundle", "public", agentBundle),
      route("GET", "/api/desktop/install.sh", "public", shellInstaller),
      route("GET", "/api/desktop/install.ps1", "public", powershellInstaller),
      route("GET", "/api/desktop/ca.crt", "public", localCa),
      route("GET", "/agent", "public", shellInstaller),
      route("GET", "/agent.ps1", "public", powershellInstaller),
    ],
  };
}

/** Desktop ports: primitives on the targets' agents, the anchor store and the administrator accounts read from the database. */
function installDesktopPorts(base: Base): void {
  installerPrimitivesBureau(PRIMITIVES_AGENT);
  installerAncres(ancresDeLaBase(base));
  installerComptesBureau({ estAdmin: async (name) => (await getUser(base, name))?.is_admin === 1 });
}

export const module: CoreModule = {
  name: "desktop",
  modes: ["main"],
  routes: (ctx) => createDesktopRoutes({ base: ctx.base }),
};

/** Desktop agent ports and connection closing, wired in every mode. */
export const ports: CoreModule = {
  name: "desktop-ports",
  wire: {
    auth: (ctx) => installDesktopPorts(ctx.base),
    relay: (ctx) => ctx.cycle.alArret("desktop agent connections", () => fermerAgentsBureau()),
  },
};
