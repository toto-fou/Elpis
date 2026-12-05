// SPDX-License-Identifier: MIT
/** packages/sandbox/test/vecteurs.test.ts — vecteurs du vrai Python (migration-kit/vecteurs/bac.py) : `docker run`, capture bornée, et scénarios de cycle de vie rejoués sur le même faux docker (appels, résultats, état). */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { surchargerConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  bwrap,
  CAPABILITIES,
  candidateTarPaths,
  CaptureBornee,
  DEFAULT_IMAGE,
  definirFabriqueAgent,
  ExecError,
  netcfgHash,
  reglagesBac,
  reglagesMontages,
  reglagesNavigateurBac,
  resolveNetworkProfileIdReglages,
  RUN_SPEC,
  sandboxAdminConfigDepuis,
  UserSandbox,
  agentEmpreinte,
} from "../src/index";
import type { EtatBac, ImageLoadState, ImageLoadStatus } from "../src/index";
import { ENVELOPPE_EXEC } from "../src/conteneur";
import { racineDepot } from "@elpis/config";
import { dossierTemporaire, FauxCli } from "./aides";
import type { Regle } from "./aides";
import { configuredImage, executorsSection, profilReseauDepuis } from "../src/test";

const { AGENT_VECTEURS, DEMARRAGE_FIGE } = vi.hoisted(() => ({
  AGENT_VECTEURS: "/opt/app/shared_infra/sandbox/agent",
  DEMARRAGE_FIGE: "#!/bin/sh\n# démarrage figé des vecteurs\n",
}));

vi.mock("node:fs", async (importOriginal) => {
  const reel = await importOriginal<Record<string, unknown>>();
  const original = reel["readFileSync"] as (...a: unknown[]) => unknown;
  const lire = (p: unknown, ...r: unknown[]): unknown =>
    String(p) === `${AGENT_VECTEURS}/demarrage.sh` ? Buffer.from(DEMARRAGE_FIGE) : original(p, ...r);
  return { ...reel, default: { ...(reel["default"] as object), readFileSync: lire }, readFileSync: lire };
});

interface Scenario {
  nom: string;
  methode: string;
  executors: Record<string, unknown>;
  profil: string | null;
  resolus: Record<string, string[]>;
  st: EtatBac | null;
  args: {
    cmd?: string[];
    workdir?: string;
    env?: Record<string, string>;
    stdin?: string;
    timeout_s?: number;
    replace?: boolean;
  };
  chargement: ImageLoadStatus | null;
  marqueur_avant: string | null;
  regles: Regle[];
  processus: [number, string, string] | null;
  appels: unknown[][];
  lances: string[][];
  agent: string[];
  stdin: [string, boolean] | null;
  resultat: { valeur: unknown } | { erreur: string; message: string; logs: string | null };
  etat: Record<string, unknown>;
}

/** Écart voulu au Python (harnais SH-10) : l'enveloppe des exec tue aussi le reste du groupe et les descendants marqués à l'échéance. */
const ENVELOPPE_PYTHON = JSON.stringify('umask 0022; t="$1"; shift; exec timeout -k 5 "$t" "$@"').slice(
  1,
  -1,
);
const BRUT = readFileSync(new URL("./vecteurs/bac.json", import.meta.url), "utf-8");
const ENVELOPPES_REMPLACEES = BRUT.split(ENVELOPPE_PYTHON).length - 1;
const V = JSON.parse(
  BRUT.replaceAll(ENVELOPPE_PYTHON, () => JSON.stringify(ENVELOPPE_EXEC).slice(1, -1)),
) as {
  agent: string;
  agent_empreinte: string;
  capabilities: string[];
  bwrap_base: string[];
  run_spec: string;
  default_image: string;
  run_args: {
    executors: unknown;
    profil: string | null;
    resolus: Record<string, string[]> | null;
    uid: number;
    nom: string;
    chemin: string;
    conteneur: string;
    profil_effectif: string;
    image: string;
    argv: string[];
  }[];
  netcfg: { profil: Record<string, unknown>; hash: string }[];
  images: { valeur: unknown; image: string }[];
  archives: { image: string; chemins: string[] }[];
  captures: { cap: number; morceaux: string[]; valeur: string; omis: number }[];
  profil_reglages: { reglages: unknown; profil: string }[];
  scenarios: Scenario[];
};

const muet = (): void => undefined;

/** Account settings as their reader hands them to the resolver: the two profile keys as text, any other form read as the empty text (D-5). */
function asSettings(r: unknown): { forced_network_profile_id: string; network_profile_id: string } {
  const o: Record<string, unknown> =
    r !== null && typeof r === "object" ? Object.fromEntries(Object.entries(r)) : {};
  const text = (k: string): string => (typeof o[k] === "string" ? o[k] : "");
  return {
    forced_network_profile_id: text("forced_network_profile_id"),
    network_profile_id: text("network_profile_id"),
  };
}

/** Rules of step 4.4 that explain a difference with the Python recording (decisions-4.4.md). */
const RULES = {
  "D-5": "a text key holds text: a number, a boolean or a list takes the default",
  "integer port": "a port is a safe integer or integer text; a fractional number is not read and is left out",
  "unreadable isolation":
    "extra_run_args that is not a list of text cannot be read: no option is kept and no container is created",
} as const;

/** Recorded cases that read differently since the executors section goes through its schema: what they give now and why. */
const DIFFERENCES: {
  readonly runArgs: Readonly<Record<string, readonly [dropped: readonly string[], rule: keyof typeof RULES]>>;
  readonly netcfg: Readonly<Record<string, readonly [hash: string, rule: keyof typeof RULES]>>;
  readonly images: Readonly<Record<string, readonly [image: string, rule: keyof typeof RULES]>>;
  readonly profiles: Readonly<Record<string, readonly [profile: string, rule: keyof typeof RULES]>>;
} = {
  profiles: { '{"network_profile_id":5}': ["isolated", "D-5"] },
  runArgs: { "frank -": [["--shm-size=1g"], "unreadable isolation"] },
  netcfg: { q: ["337cf96b8710", "integer port"] },
  images: {
    "5": ["elpis/sandbox:1.8.0", "D-5"],
    true: ["elpis/sandbox:1.8.0", "D-5"],
    '["a"]': ["elpis/sandbox:1.8.0", "D-5"],
  },
};

beforeAll(() => {
  reglagesMontages.agentDir = V.agent;
  // Vecteurs du Python, sans navigateur : aucun montage du navigateur de la machine qui lance les essais.
  reglagesNavigateurBac.playwright = "/nonexistent/ms-playwright";
  vi.stubEnv("SANDBOX_READINESS_CACHE", "0");
});

afterAll(() => {
  reglagesMontages.agentDir = null;
  reglagesNavigateurBac.playwright = null;
  vi.unstubAllEnvs();
});

describe("constantes", () => {
  it("options communes de la prison bwrap", () => {
    expect(bwrap.baseArgv()).toEqual(V.bwrap_base);
  });

  it("capacités, version des options, image livrée, empreinte de l'agent", () => {
    expect([CAPABILITIES, RUN_SPEC, DEFAULT_IMAGE, agentEmpreinte()]).toEqual([
      V.capabilities,
      V.run_spec,
      V.default_image,
      V.agent_empreinte,
    ]);
  });
});

describe("_build_run_args", () => {
  it.each(V.run_args.map((c) => [`${c.nom || "(vide)"} ${c.profil ?? "-"}`, c] as const))("%s", (name, c) => {
    const cfg = sandboxAdminConfigDepuis(executorsSection(c.executors), muet);
    const sb = new UserSandbox(c.uid, c.nom, c.chemin, cfg, c.profil, { cli: new FauxCli() });
    expect([sb.containerName, sb.networkProfile.id, cfg.image]).toEqual([
      c.conteneur,
      c.profil_effectif,
      c.image,
    ]);
    const [dropped = []] = DIFFERENCES.runArgs[name] ?? [];
    expect(sb.buildRunArgs(sb.networkProfile, c.resolus)).toEqual(c.argv.filter((a) => !dropped.includes(a)));
    expect(cfg.unreadableKeys).toEqual(dropped.length > 0 ? ["executors.extra_run_args"] : []);
  });
});

describe("empreintes, images, archives, profil des réglages", () => {
  it("netcfg_hash", () => {
    for (const c of V.netcfg) {
      const id = String(c.profil["id"]);
      expect(netcfgHash(profilReseauDepuis(c.profil, muet)), id).toBe(DIFFERENCES.netcfg[id]?.[0] ?? c.hash);
    }
  });
  it("configured_image", () => {
    for (const c of V.images) {
      const key = JSON.stringify(c.valeur);
      expect(configuredImage(c.valeur), key).toBe(DIFFERENCES.images[key]?.[0] ?? c.image);
    }
  });
  it("_candidate_tar_paths", () => {
    for (const c of V.archives)
      expect(candidateTarPaths(c.image).map((p) => p.replace(racineDepot(), "{racine}"))).toEqual(c.chemins);
  });
  it("resolve_network_profile_id", () => {
    for (const c of V.profil_reglages) {
      const key = JSON.stringify(c.reglages);
      expect(resolveNetworkProfileIdReglages(asSettings(c.reglages)), key).toBe(
        DIFFERENCES.profiles[key]?.[0] ?? c.profil,
      );
    }
  });
});

describe("differences with the Python recording", () => {
  it("each names a recorded case and a documented rule", () => {
    const named = <T>(
      section: string,
      cases: Readonly<Record<string, readonly [T, keyof typeof RULES]>>,
      recorded: readonly string[],
    ): void => {
      for (const [key, [, rule]] of Object.entries(cases)) {
        expect(recorded, `${section} › ${key}`).toContain(key);
        expect(RULES[rule]).toMatch(/\w/u);
      }
    };
    named(
      "runArgs",
      DIFFERENCES.runArgs,
      V.run_args.map((c) => `${c.nom || "(vide)"} ${c.profil ?? "-"}`),
    );
    named(
      "netcfg",
      DIFFERENCES.netcfg,
      V.netcfg.map((c) => String(c.profil["id"])),
    );
    named(
      "images",
      DIFFERENCES.images,
      V.images.map((c) => JSON.stringify(c.valeur)),
    );
    named(
      "profiles",
      DIFFERENCES.profiles,
      V.profil_reglages.map((c) => JSON.stringify(c.reglages)),
    );
  });
});

describe("_BoundedCapture", () => {
  it("capture bornée : tête, queue, milieu compté", () => {
    for (const c of V.captures) {
      const b = new CaptureBornee(c.cap);
      for (const m of c.morceaux) b.add(Buffer.from(m, "hex"));
      expect([b.value().toString("hex"), b.dropped]).toEqual([c.valeur, c.omis]);
    }
  });
});

/** Mode Unix en texte `oct()` de Python. */
function oct(mode: number): string {
  return `0o${(mode & 0o777).toString(8)}`;
}

async function jouer(sc: Scenario, sb: UserSandbox, cli: FauxCli): Promise<unknown> {
  const a = sc.args;
  switch (sc.methode) {
    case "_ensure_running_locked":
      return sb.ensureRunningLocked(sc.st as EtatBac);
    case "_config_matches":
      return sb.configMatches();
    case "container_ip":
      return sb.containerIp();
    case "daemon_reachable":
      return sb.daemonReachable();
    case "start_agent":
      await sb.startAgent(a.replace ?? false);
      return null;
    case "exec": {
      if (sc.processus) cli.processus = { rc: sc.processus[0], out: sc.processus[1], err: sc.processus[2] };
      const r = await sb.exec(a.cmd ?? [], {
        ...(a.workdir ? { workdirInContainer: a.workdir } : {}),
        ...(a.env ? { env: a.env } : {}),
        ...(a.timeout_s ? { timeoutS: a.timeout_s } : {}),
        ...(a.stdin !== undefined ? { stdin: Buffer.from(a.stdin) } : {}),
      });
      return {
        returncode: r.returncode,
        stdout: r.stdout.toString("latin1"),
        stderr: r.stderr.toString("latin1"),
        timed_out: r.timed_out,
        executor_tag: r.executor_tag,
        container_id: r.container_id,
      };
    }
    case "stop":
    case "destroy":
    case "purge":
      await sb[sc.methode]();
      return null;
    case "restart":
      return sb.restart();
    case "ensure_running":
      return sb.ensureRunning();
    case "status":
      return sb.status();
    case "stats":
      return sb.stats();
  }
  throw new Error(`méthode inconnue : ${sc.methode}`);
}

describe("scénarios de cycle de vie (faux docker)", () => {
  it("écart SH-10 déclaré : l'enveloppe Python des exec remplacée dans les vecteurs", () => {
    expect(ENVELOPPES_REMPLACEES).toBeGreaterThan(0);
  });

  it.each(V.scenarios.map((s) => [s.nom, s] as const))("%s", async (_n, sc) => {
    const [tmp, nettoyer] = dossierTemporaire("elpis-bac-vecteurs-");
    const racine = path.join(tmp, "sb");
    const travail = path.join(racine, "alice", "work");
    mkdirSync(travail, { recursive: true });
    if (sc.marqueur_avant)
      writeFileSync(path.join(racine, "alice", ".work-modes-v1"), sc.marqueur_avant, "utf-8");
    const restaurer = surchargerConfig({ SANDBOX_DIR: racine });
    const attente = reglagesBac.attenteCreationMs;
    reglagesBac.attenteCreationMs = 0;
    const agent: string[] = [];
    definirFabriqueAgent(() => ({
      hello: async () => {
        agent.push("hello");
        return {};
      },
      archive: () => Promise.reject(new Error("inutile")),
      extract: () => Promise.reject(new Error("inutile")),
    }));
    try {
      const regles = JSON.parse(JSON.stringify(sc.regles).replaceAll("{racine}", racine)) as Regle[];
      const cli = new FauxCli(regles);
      const sb = new UserSandbox(
        1,
        "alice",
        travail,
        sandboxAdminConfigDepuis(executorsSection(sc.executors), muet),
        sc.profil,
        {
          cli,
          resoudreDomaines: async () => ({ ...sc.resolus }),
          chargerImage: async (image: string, o: { blocking?: boolean }): Promise<ImageLoadState> => {
            cli.appels.push(["<charger>", image, o.blocking ?? false]);
            const status = sc.chargement ?? "loaded";
            return {
              status,
              image,
              started_at: null,
              finished_at: null,
              archive_path: null,
              error: status !== "loaded" ? "archive introuvable" : null,
              progress_msg: status === "loading" ? "Chargement de l'image (612 MB)…" : "x",
            };
          },
        },
      );
      let resultat: unknown;
      try {
        resultat = { valeur: (await jouer(sc, sb, cli)) ?? null };
      } catch (e) {
        resultat = {
          erreur: (e as Error).name,
          message: (e as Error).message,
          logs: e instanceof ExecError ? e.containerLogs : null,
        };
      }
      const remplacer = (v: unknown): unknown => JSON.parse(JSON.stringify(v).replaceAll(racine, "{racine}"));
      const marqueur = path.join(racine, "alice", ".work-modes-v1");
      const dossierAgent = path.join(racine, "alice", ".elpis-agent");
      expect(remplacer(cli.appels)).toEqual(sc.appels);
      expect(remplacer(cli.lances)).toEqual(sc.lances);
      expect(remplacer(resultat)).toEqual(sc.resultat);
      expect(agent).toEqual(sc.agent);
      const entree = cli.entrees[0];
      expect(entree ? [entree.recu.toString("latin1"), entree.ferme] : null).toEqual(sc.stdin);
      expect({
        montage: sb.mountVerified,
        config: sb.configVerified,
        droits: sb.modesVerified,
        reportee: sb.recreationReportee,
        reessai: sb.configRetryAt > 0,
        marqueur: existsSync(marqueur) ? readFileSync(marqueur, "utf-8") : null,
        dossier_agent: existsSync(dossierAgent) ? oct(statSync(dossierAgent).mode) : null,
        dossier_relais: existsSync(path.join(racine, ".elpis-relay")),
        racine_privee: (statSync(racine).mode & 0o777) === 0o700,
      }).toEqual(sc.etat);
    } finally {
      definirFabriqueAgent(null);
      reglagesBac.attenteCreationMs = attente;
      restaurer();
      nettoyer();
    }
  });
});
