// SPDX-License-Identifier: MIT
/** apps/core/src/web/routes.ts — pages (those of `app-paths.ts`, `/admin`), static files, public configuration, welcome logo and application logo. */
import { createHash } from "node:crypto";
import { join } from "node:path";

import { HttpError, warnThrottled } from "@elpis/common";
import { config, configFile, configView, featureEnabled, httpsEnabled, httpsPorts } from "@elpis/config";
import { Base64DecodeError, urlsafeB64Decode } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import { APP_PATHS } from "./app-paths";
import {
  CHEMIN_APERCU_CODE,
  PAGE_APERCU_CODE,
  POLITIQUE_APERCU_CODE,
  Pages,
  adminSeparatedPage,
  enteteCsp,
  modeCspConfigure,
  withDefaultSkin,
} from "./pages";
import { currentLanguage } from "../language";
import { adresseEcoute, hotePourConfig } from "../ecoute";
import { servirStatique } from "./statiques";
import { resoudreUrlPublique } from "./urls-publiques";
import type { Process, RequetePublique } from "./urls-publiques";
import type { ModeApp } from "../mode";
import { PRODUCT_VERSION } from "../version";
import type { DefinitionRoute, Famille } from "../routes";
import { previewOriginFor } from "../web-preview";
import { drapeauxVoix } from "../voice/config";

const SANS_CACHE = {
  "cache-control": "no-cache, no-store, must-revalidate",
  pragma: "no-cache",
  expires: "0",
};
const PAGE_ABSENTE = (fichier: string): string =>
  `<h1>${fichier} missing</h1><p>Run <code>./elpis start</code> from the project root.</p>`;
type Dict = Record<string, unknown>;

/** Active SSO login methods as seen by the login page (`login_methods`, `auth_origin`). */
export type MethodesConnexion = () => Promise<Record<string, unknown>>;

function dict(v: unknown): Dict | undefined {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Dict) : undefined;
}

function requetePublique(req: FastifyRequest): RequetePublique {
  const entete = (nom: string): string | undefined => {
    const v = req.headers[nom];
    return Array.isArray(v) ? v[0] : v;
  };
  return { entete, hoteClient: req.ip, schema: req.protocol };
}

/** True if the core processes listen only on the local loopback (`security.listen`, HTTPS, `BIND`); unreadable → false. */
function ecouteEnBouclage(): boolean {
  try {
    const defaut = hotePourConfig(configView() as Record<string, unknown>);
    const { hote } = adresseEcoute(process.env["BIND"], "main", defaut);
    return hote === "127.0.0.1" || hote === "::1" || hote === "localhost";
  } catch (e) {
    warnThrottled("[web] listen address unreadable", e);
    return false;
  }
}

function urlPublique(nomEnv: string, req: FastifyRequest, cible: Process): string {
  return resoudreUrlPublique((process.env[nomEnv] ?? "").trim(), requetePublique(req), cible, {
    actif: httpsEnabled(),
    ports: httpsPorts(),
    bouclage: ecouteEnBouclage(),
  });
}

interface ImageStockee {
  type: string;
  octets: Buffer;
  empreinte: string;
}

/** Default Elpis logo: image of the welcome screen and side panel, and assistant avatar. */
const LOGO_ELPIS = "/static/elpis-256.png";
/** Types served for the application logo (the interface cropping produces PNG or WebP). */
const TYPES_LOGO = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

/** `(mimetype, bytes, fingerprint)` of an image stored as a data URI (base64 decoded like `b64decode`), or nothing. */
function imageDataUri(brut: string): ImageStockee | undefined {
  if (!brut.startsWith("data:")) return undefined;
  const virgule = brut.indexOf(",");
  if (virgule < 0) return undefined;
  const type = brut.slice(5, virgule).split(";")[0] || "image/png";
  let octets: Buffer;
  try {
    octets = urlsafeB64Decode(brut.slice(virgule + 1).replace(/[-_]/g, ""));
  } catch (e) {
    if (e instanceof Base64DecodeError) return undefined;
    throw e;
  }
  return { type, octets, empreinte: createHash("sha256").update(octets).digest("hex").slice(0, 16) };
}

function logoAccueil(): ImageStockee | undefined {
  return imageDataUri(configFile().welcome.image_b64);
}

/** Logo uploaded by the administrator (`app_info.logo_b64`), of a served image type only; it is also the assistant avatar. */
function logoApplication(): ImageStockee | undefined {
  const logo = imageDataUri(configFile().app_info.logo_b64);
  return logo && logo.octets.length > 0 && TYPES_LOGO.has(logo.type.toLowerCase()) ? logo : undefined;
}

/** Public configuration: the appearance sections as the console wrote them (relayed whole to the client) and the flags this process applies. */
function configPublique(req: FastifyRequest, mode: ModeApp): Dict {
  const vue = configView();
  const defautAccueil = {
    type: "image",
    icon: "ph-sparkle text-blue-500",
    size: 112,
    width: 112,
    height: 112,
    image_b64: LOGO_ELPIS,
  };
  let accueil: Dict = { ...defautAccueil, ...(dict(vue["welcome"]) ?? {}) };
  if (
    accueil["type"] === "image" &&
    !(typeof accueil["image_b64"] === "string" && accueil["image_b64"] !== "")
  )
    accueil["image_b64"] = defautAccueil.image_b64;
  // A path stored without its leading slash would be read from the address of the page.
  const stored = accueil["image_b64"];
  if (typeof stored === "string" && stored.startsWith("static/")) accueil["image_b64"] = `/${stored}`;
  const logo = logoAccueil();
  if (logo) accueil = { ...accueil, image_b64: `/api/welcome-image?v=${logo.empreinte}` };
  const [stt, tts] = drapeauxVoix();
  const logoApp = logoApplication();
  return {
    welcome: accueil,
    app_info:
      "app_info" in vue
        ? vue["app_info"]
        : {
            name: "Elpis",
            version: PRODUCT_VERSION,
            team_name: "Elpis",
            engine: "llama.cpp",
            description: "",
            icon_type: "phosphor",
            icon: "ph-robot",
            icon_color: "#ffffff",
            icon_bg: "#0f172a",
            logo_b64: "",
          },
    // Deliberate choice: fingerprinted address of the app logo, assistant avatar everywhere.
    app_logo_url: logoApp ? `/api/app-logo?v=${logoApp.empreinte}` : LOGO_ELPIS,
    i18n: configFile().i18n,
    login_page:
      "login_page" in vue
        ? vue["login_page"]
        : {
            // Empty: the interface writes its own, in the visitor's language.
            title: "",
            subtitle: "",
            icon_type: "phosphor",
            icon: "ph-robot",
            icon_color: "#ffffff",
            icon_bg: "#2563eb",
            logo_b64: "",
            bg_color: "",
            card_color: "",
            text_color: "",
            btn_color: "",
          },
    admin_url: urlPublique("ADMIN_PUBLIC_URL", req, "admin"),
    main_url: urlPublique("MAIN_PUBLIC_URL", req, "main"),
    app_mode: mode,
    features: {
      agents: Boolean(config.AGENTS_ENABLED),
      office_preview: featureEnabled("office_preview"),
      voice_stt: stt,
      voice_tts: tts,
    },
  };
}

/** Interface routes of a process; the `apps/frontend/` folder and the BUILD_ID come from the config. */
export function creerFamilleInterface(mode: ModeApp, methodes?: MethodesConnexion): Famille {
  const frontend = join(config.PROJECT_ROOT, "apps", "frontend");
  const pages = new Pages(frontend, config.BUILD_ID);
  const page =
    (fichier: string, entetes: Record<string, string>) => (req: FastifyRequest, rep: FastifyReply) => {
      let html: string;
      try {
        html = withDefaultSkin(pages.rendre(fichier, currentLanguage()));
      } catch (e) {
        if (mode !== "admin" || (e as { code?: string }).code !== "ENOENT") throw e;
        return rep.code(500).type("text/html; charset=utf-8").send(PAGE_ABSENTE(fichier));
      }
      // CSP of the application pages, per `security.csp` (read again at each page: switches without restart).
      return rep
        .type("text/html; charset=utf-8")
        .headers({
          ...entetes,
          ...enteteCsp(modeCspConfigure(), mode === "main" ? previewOriginFor(req) : ""),
        })
        .send(html);
    };
  const adminRedirige = (req: FastifyRequest, rep: FastifyReply) => {
    const cible = urlPublique("ADMIN_PUBLIC_URL", req, "admin");
    if (cible)
      return rep.redirect(
        cible.replace(/[^\w.~:/%#?=@[\]!$&'()*+,;-]/gu, (c) => encodeURIComponent(c)),
        302,
      );
    return rep.type("text/html; charset=utf-8").send(adminSeparatedPage());
  };
  const routes: DefinitionRoute[] = [
    {
      methode: ["GET", "HEAD"],
      chemin: "/static/*",
      processus: ["main", "admin"],
      acces: "public",
      traiter: servirStatique(frontend),
    },
    {
      // HTML preview of code blocks: its own policy (about:srcdoc would inherit that of the page).
      methode: "GET",
      chemin: CHEMIN_APERCU_CODE,
      processus: ["main", "admin"],
      acces: "public",
      traiter: (_req, rep) =>
        rep
          .type("text/html; charset=utf-8")
          .headers({ ...SANS_CACHE, "content-security-policy": POLITIQUE_APERCU_CODE })
          .send(PAGE_APERCU_CODE),
    },
    {
      methode: "GET",
      chemin: "/api/public-config",
      processus: ["main", "admin"],
      acces: "public",
      traiter: async (req) => ({
        ...configPublique(req, mode),
        ...(methodes === undefined ? {} : await methodes()),
      }),
    },
    {
      methode: "GET",
      chemin: "/api/welcome-image",
      processus: ["main"],
      acces: "public",
      traiter: (_req, rep) => {
        const logo = logoAccueil();
        if (!logo) throw new HttpError(404, "No welcome logo stored.");
        return rep
          .type(logo.type.startsWith("text/") ? `${logo.type}; charset=utf-8` : logo.type)
          .headers({ "cache-control": "public, max-age=31536000, immutable", etag: `"${logo.empreinte}"` })
          .send(logo.octets);
      },
    },
    {
      // Specific to TS: application logo served separately (the data URI is not repeated in each bubble).
      methode: "GET",
      chemin: "/api/app-logo",
      processus: ["main", "admin"],
      acces: "public",
      traiter: (_req, rep) => {
        const logo = logoApplication();
        if (!logo) throw new HttpError(404, "No application logo stored.");
        return rep
          .type(logo.type)
          .headers({
            "cache-control": "public, max-age=31536000, immutable",
            etag: `"${logo.empreinte}"`,
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          })
          .send(logo.octets);
      },
    },
  ];
  if (mode === "admin") {
    for (const chemin of ["/", "/admin", "/admin/"]) {
      routes.push({
        methode: "GET",
        chemin,
        processus: ["admin"],
        acces: "public",
        traiter: page("admin.html", { "cache-control": SANS_CACHE["cache-control"] }),
      });
    }
  } else {
    for (const chemin of APP_PATHS) {
      routes.push({
        methode: "GET",
        chemin,
        processus: ["main"],
        acces: "public",
        traiter: page("index.html", SANS_CACHE),
      });
    }
    for (const chemin of ["/admin", "/admin/"]) {
      routes.push({ methode: "GET", chemin, processus: ["main"], acces: "public", traiter: adminRedirige });
    }
  }
  return { nom: "interface", routes };
}
