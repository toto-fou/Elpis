// SPDX-License-Identifier: MIT
/** packages/sandbox/test/durcissement.test.ts — durcissement du bac : PATH du conteneur et des étapes root, entrée directe du compte, sudo refusé, aucun retrait de privilèges par `setpriv`. */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

import { brancherJournal, journalStderr } from "@elpis/common";
import { parseConfigFile, overrideConfig } from "@elpis/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  agentFingerprint,
  CAPABILITIES_SUDO,
  closeNetwork,
  networkInPlace,
  runningAccounts,
  stopOutdated,
  setProfileSource,
  definirFabriqueAgent,
  ExecError,
  BROWSER_MOUNTS,
  configBacDepuis,
  ACCOUNT_PATH,
  sandboxSettings,
  mountSettings,
  browserMountSources,
  RUN_SPEC,
  UserSandbox,
} from "../src/index";
import {
  ROOT_ENTRY,
  isEntryAllowed,
  ENTRY_FORMAT,
  readEntry,
  SYSTEM_PATH,
  hardenedUser,
} from "../src/hardening";
import { CLOSE_SCRIPT } from "../src/closed";
import { startScriptFingerprint, START_SCRIPT } from "../src/montages";
import { dossierTemporaire, FauxCli } from "./aides";
import { proxyWithoutContainer } from "./egress-program";
import type { Regle } from "./aides";
import type { EtatBac, ImageLoadState } from "../src/index";
import { executorsSection, profilReseauDepuis, sandboxConfigOf } from "../src/test";

const PROFILS = [
  { id: "open", name: "Ouvert", mode: "bridge" },
  { id: "lan", name: "LAN", mode: "allowlist_ip", ips: ["10.0.0.0/24"], dns: ["9.9.9.9"] },
];
/** Réglages d'un bac durci : `sudo` refusé. */
const SANS_SUDO = { allow_sudo: false };
const SYSTEME = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
const ROOT = ["-u", "0:0", "-e", `PATH=${SYSTEME}`, "-w", "/"];
const CONTENEUR = "elpis-sb-alice";

let tmp: string;
let nettoyer: () => void;
let restaurer: () => void;
let travail: string;
let attente: number;

beforeAll(() => {
  browserMountSources.playwright = "/nonexistent/ms-playwright";
});

afterAll(() => {
  mountSettings.agentDir = null;
  browserMountSources.playwright = null;
});

beforeEach(() => {
  [tmp, nettoyer] = dossierTemporaire("elpis-bac-dur-");
  travail = path.join(tmp, "sb", "alice", "work");
  mkdirSync(travail, { recursive: true });
  mkdirSync(path.join(tmp, "agent"));
  for (const f of ["start.sh", "egress.py"]) writeFileSync(path.join(tmp, "agent", f), "#!/bin/sh\n");
  mountSettings.agentDir = path.join(tmp, "agent");
  restaurer = overrideConfig({ SANDBOX_DIR: path.join(tmp, "sb") });
  vi.stubEnv("SANDBOX_READINESS_CACHE", "0");
  attente = sandboxSettings.creationWaitMs;
  sandboxSettings.creationWaitMs = 0;
  definirFabriqueAgent(() => ({
    hello: async () => ({}),
    archive: () => Promise.reject(new Error("inutile")),
    extract: () => Promise.reject(new Error("inutile")),
  }));
});

afterEach(() => {
  definirFabriqueAgent(null);
  sandboxSettings.creationWaitMs = attente;
  restaurer();
  vi.unstubAllEnvs();
  nettoyer();
});

function bacDe(executors: Record<string, unknown> = {}, regles: Regle[] = []) {
  const cli = new FauxCli(regles);
  const cfg = sandboxConfigOf(executors);
  const sb = new UserSandbox(1, "alice", travail, cfg, { cli });
  return { sb, cli };
}

/** Règles d'un conteneur en marche, monté sur `travail`, à jour pour les réglages de `sb`. */
function reglesAJour(sb: UserSandbox, extra: Regle[] = []): Regle[] {
  const options = `${RUN_SPEC}|${sb.cfg.image}|${agentFingerprint()}|${startScriptFingerprint()}|${sb.hardened ? "1" : "0"}|${sb.accountUser()}\n`;
  return [
    {
      motif: ["container", "inspect"],
      out: `abc123|/${CONTENEUR}|true|${sb.cfg.image}|2026-10-10T00:00:00Z\n`,
    },
    { motif: ["~.Mounts"], out: `${travail}\n` },
    { motif: ["~elpis.spec"], out: options },
    ...extra,
  ];
}

function bacEnMarche(executors: Record<string, unknown> = {}, extra: Regle[] = []) {
  return bacDe(executors, reglesAJour(bacDe(executors).sb, extra));
}

const pos = (a: readonly unknown[], v: string): number => a.indexOf(v);

describe("constantes", () => {
  it("PATH du système sans dossier de /work, PATH du compte et entrée root", () => {
    expect(SYSTEM_PATH).toBe(SYSTEME);
    expect(ACCOUNT_PATH).toBe(`/work/.python-user/bin:/work/.local/bin:/work/.npm-global/bin:${SYSTEME}`);
    expect(ROOT_ENTRY).toEqual(ROOT);
    expect(SYSTEM_PATH).not.toContain("/work");
  });

  it("plus d'export privdrop", async () => {
    expect("privdrop" in (await import("../src/index"))).toBe(false);
  });

  it("version of the run options: 16", () => {
    expect(RUN_SPEC).toBe("16");
  });
});

describe("docker run", () => {
  it.each([true, false])("sudo %s : --no-healthcheck, PATH du système, jamais /work", (allow_sudo) => {
    const argv = bacDe({ allow_sudo }).sb.buildRunArgs();
    expect(argv[pos(argv, "--init") + 1]).toBe("--no-healthcheck");
    const i = argv.findIndex((a, k) => a === "-e" && argv[k + 1]?.startsWith("PATH="));
    expect(argv[i + 1]).toBe(`PATH=${SYSTEME}`);
    expect(argv[i + 2]).toBe("-e");
    expect(argv[i + 3]).toBe("HOME=/work");
    expect(new Set(argv.filter((a) => a.startsWith("PATH=")))).toEqual(new Set([`PATH=${SYSTEME}`]));
    expect(argv).toContain(`elpis.spec=${RUN_SPEC}`);
  });

  it.each([true, false])(
    "sudo %s : aucun réseau, DNS du relais, jamais NET_ADMIN ni règle du profil",
    (allow_sudo) => {
      const argv = bacDe({ allow_sudo, network_profiles: PROFILS }).sb.buildRunArgs();
      const apres = (option: string): string[] => argv.filter((_, i) => argv[i - 1] === option);
      expect(apres("--network")).toEqual(["none"]);
      expect(apres("--dns")).toEqual(["198.18.0.1"]);
      expect(argv).not.toContain("NET_ADMIN");
      expect(argv).toContain(`no-new-privileges:${!allow_sudo}`);
      expect(argv.filter((a) => a.startsWith("no-new-privileges"))).toHaveLength(1);
    },
  );
});

describe("docker run : mémoire, vidage mémoire et journal bornés", () => {
  it("swap = mémoire, aucun core dump, journal json-file de 2 x 1 Mo", () => {
    const { sb } = bacDe();
    const argv = sb.buildRunArgs();
    const apres = (v: string, n = 1): string | undefined => argv[argv.indexOf(v) + n];
    expect(apres("--memory")).toBe(`${sb.cfg.memory_mb}m`);
    expect(apres("--memory-swap")).toBe(apres("--memory"));
    expect(apres("--ulimit")).toBe("core=0:0");
    expect(argv.slice(argv.indexOf("--log-driver"), argv.indexOf("--log-driver") + 6)).toEqual([
      "--log-driver",
      "json-file",
      "--log-opt",
      "max-size=1m",
      "--log-opt",
      "max-file=2",
    ]);
  });

  it("la limite du réglage suit : --memory-swap reprend memory_mb", () => {
    const argv = bacDe({ limits: { memory_mb: 512 } }).sb.buildRunArgs();
    expect(argv.slice(argv.indexOf("--memory"), argv.indexOf("--memory") + 4)).toEqual([
      "--memory",
      "512m",
      "--memory-swap",
      "512m",
    ]);
  });
});

describe("exec : entrée directe sous l'UID du compte", () => {
  it("--user 10001:10001, ni setpriv ni 0:0, PATH du compte par défaut", async () => {
    const { sb, cli } = bacEnMarche();
    await sb.exec(["echo", "hi"]);
    const argv = cli.lances[0] as string[];
    expect(argv.slice(1, 5)).toEqual(["exec", "--user", "10001:10001", "--workdir"]);
    expect(argv).not.toContain("setpriv");
    expect(argv).not.toContain("0:0");
    expect(argv.filter((a) => a.startsWith("PATH="))).toEqual([`PATH=${ACCOUNT_PATH}`]);
    expect(argv[pos(argv, CONTENEUR) + 1]).toBe("sh");
    expect(JSON.stringify(cli.appels)).not.toContain("setpriv");
  });

  it("PATH de l'appelant gardé tel quel, avant les valeurs GIT_CONFIG par défaut", async () => {
    const { sb, cli } = bacEnMarche();
    await sb.exec(["env"], { env: { B: "2", PATH: "/work/x/bin:/usr/bin" } });
    const argv = cli.lances[0] as string[];
    expect(argv.filter((a) => a.startsWith("PATH="))).toEqual(["PATH=/work/x/bin:/usr/bin"]);
    const env = argv.slice(pos(argv, "--workdir") + 2, pos(argv, CONTENEUR));
    expect(env).toEqual([
      "-e",
      "B=2",
      "-e",
      "PATH=/work/x/bin:/usr/bin",
      "-e",
      "GIT_CONFIG_COUNT=1",
      "-e",
      "GIT_CONFIG_KEY_0=safe.directory",
      "-e",
      "GIT_CONFIG_VALUE_0=*",
    ]);
  });

  it("exec_user du compte repris tel quel", async () => {
    const { sb, cli } = bacEnMarche({ exec_user: "2000:3000" });
    await sb.exec(["id"]);
    expect((cli.lances[0] as string[]).slice(2, 4)).toEqual(["--user", "2000:3000"]);
  });

  it.each([true, false])(
    "something closed, sudo %s: the account's own programs enter under another group",
    async (allow_sudo) => {
      const { sb, cli } = bacEnMarche({ allow_sudo });
      const gain = JSON.stringify([`no-new-privileges:${!allow_sudo}`]);
      cli.entree = [0, Buffer.from(`false\nnull\n${gain}\n"none"\n{"none":{}}\n`), Buffer.alloc(0)];
      expect([sb.ownUser(), sb.isClosed("/work/app")]).toEqual(["10001:10001", false]);
      await sb.close(["/work/app"]);
      expect(cli.appels.at(-1)?.slice(0, 11)).toEqual(["exec", ...ROOT, CONTENEUR, "sh", "-c", CLOSE_SCRIPT]);
      expect(sb.ownUser()).toBe("10001:10004");
      // The path itself and what it holds, never a name that only starts alike.
      const files = ["/work/app", "/work/app/src/a.py", "/work/apple", "/work", "/work/other/app"];
      expect(files.map((f) => sb.isClosed(f))).toEqual([true, true, false, false, false]);
      await sb.startAgent(true, true);
      const [made, killed, started] = cli.appels.slice(-3).map((a) => a.join(" "));
      // The folder of its socket is looked for again, and made with the rest when it is missing.
      expect(made).toContain("10001:10001 /work/app");
      expect(killed).toContain("pkill -KILL -f server.py .*--socket /run/elpis/own/agent.sock");
      expect(started).toMatch(
        /--user 10001:10004 -e PATH=\/usr\/local\/sbin\S* .*own\/agent\.sock --own 15$/u,
      );
      await sb.exec(["id"]);
      expect((cli.lances[0] as string[]).slice(2, 4)).toEqual(["--user", "10001:10001"]);
    },
  );

  it("an assistant set to run as root reads everything: nothing is closed, nobody changes group", async () => {
    const { sb, cli } = bacEnMarche({ exec_user: "0:0" });
    await sb.close(["/work/app"]);
    expect([sb.ownUser(), cli.appels]).toEqual(["0:0", []]);
  });

  it("tuerExec (abandon) sous l'UID du compte, sans étape root", async () => {
    const { sb, cli } = bacEnMarche();
    const stop = new AbortController();
    const base = cli.start.bind(cli);
    // Processus qui ne finit qu'une fois tué : l'abandon passe par tuerExec.
    cli.start = (args, o) => {
      base(args, o);
      let fin: (rc: number) => void = () => undefined;
      return {
        stdin: null,
        stdout: Readable.from([]),
        stderr: Readable.from([]),
        done: new Promise<number>((ok) => (fin = ok)),
        kill: () => fin(-9),
      };
    };
    const p = sb.exec(["sleep", "9"], { signal: stop.signal });
    await vi.waitFor(() => expect(cli.lances).toHaveLength(1));
    stop.abort(new Error("annulé"));
    await expect(p).rejects.toThrow();
    const tuer = cli.appels.find((a) => a.includes("tuer-exec")) as string[];
    expect(tuer.slice(0, 3)).toEqual(["exec", "--user", "10001:10001"]);
    expect(tuer).not.toContain("setpriv");
  });

  it("recréation reportée : aucune commande dans un conteneur aux options périmées", async () => {
    const { sb, cli } = bacEnMarche();
    await sb.ensureRunning();
    sb.deferredRecreation = "Recréation reportée";
    sb.configVerified = true;
    await expect(sb.exec(["id"])).rejects.toThrow(ExecError);
    await expect(sb.exec(["id"])).rejects.toThrow("Recréation reportée");
    expect(cli.lances).toEqual([]);
  });
});

describe("agent : sous exec_user, PATH du compte", () => {
  it("startAgent", async () => {
    const { sb, cli } = bacDe();
    await sb.startAgent();
    const argv = cli.appels.at(-1) as unknown[];
    expect(argv.slice(0, 8)).toEqual([
      "exec",
      "-d",
      "--user",
      "10001:10001",
      "-e",
      `PATH=${ACCOUNT_PATH}`,
      "-e",
      "NPM_CONFIG_PREFIX=/work/.npm-global",
    ]);
    expect(argv[8]).toBe(CONTENEUR);
    expect(argv[9]).toBe("/usr/bin/python3");
    expect(JSON.stringify(argv)).not.toContain("setpriv");
  });
});

describe("étapes root de l'hôte : exec -u 0:0 -e PATH=<système> -w /", () => {
  it("droits de /work (réconciliation au démarrage)", async () => {
    const { sb, cli } = bacEnMarche();
    await sb.ensureRunning();
    const etape = cli.appels.find((a) => a.includes("sh") && a.includes("--")) as unknown[];
    expect(etape.slice(0, 9)).toEqual(["exec", ...ROOT, CONTENEUR, "sh"]);
    expect(etape.slice(-4, -1)).toEqual(["--", "10001:10001", "1"]);
  });

  it("purge : pkill puis find", async () => {
    const { sb, cli } = bacEnMarche();
    await sb.purge();
    const pkill = cli.appels.find((a) => a.includes("pkill")) as unknown[];
    const find = cli.appels.find((a) => a.includes("find")) as unknown[];
    expect(pkill.slice(0, 12)).toEqual(["exec", ...ROOT, CONTENEUR, "pkill", "-KILL", "-U", "10001,10002"]);
    expect(find.slice(0, 9)).toEqual(["exec", ...ROOT, CONTENEUR, "find"]);
    expect(find).toContain("-delete");
  });

  it("agent remplacé : pkill de l'ancien serveur, puis lancement sous le compte", async () => {
    const { sb, cli } = bacDe();
    await sb.startAgent(true);
    const pkill = cli.appels.find((a) => a.includes("pkill")) as unknown[];
    expect(pkill.slice(0, 8)).toEqual(["exec", ...ROOT, CONTENEUR]);
    expect(pkill.slice(8, 11)).toEqual(["pkill", "-KILL", "-f"]);
    const lance = cli.appels.find((a) => a[1] === "-d") as unknown[];
    expect(lance.slice(0, 4)).toEqual(["exec", "-d", "--user", "10001:10001"]);
  });

  it("arrêt du navigateur", async () => {
    const { sb, cli } = bacDe();
    await sb.stopBrowser();
    const pkill = cli.appels.find((a) => a.includes("pkill")) as unknown[];
    expect(pkill.slice(0, 11)).toEqual(["exec", ...ROOT, CONTENEUR, "pkill", "-TERM", "-f"]);
    expect(pkill[11]).toBe(BROWSER_MOUNTS.bundle);
  });
});

it.each([
  [true, true],
  [false, false],
])(
  "inspection des options en échec, sudo %s : à jour %s (un conteneur durci est recréé)",
  async (allow_sudo, aJour) => {
    const { sb } = bacDe({ allow_sudo }, [{ motif: ["~elpis.spec"], rc: 1 }]);
    expect(await sb.configMatches()).toBe(aJour);
  },
);

const A_RELANCER = "The sandbox must be restarted. If the problem persists, ask your administrator.";
const SANS = 'false\nnull\n["no-new-privileges:false"]\n"none"\n{"none":{}}\n';
const NET_SANS_GAIN = 'false\n["NET_ADMIN"]\n["no-new-privileges:false"]\n"none"\n{"none":{}}\n';
const SANS_GAIN = 'false\nnull\n["no-new-privileges:true"]\n"none"\n{"none":{}}\n';
const NET_AVEC_GAIN = 'false\n["NET_ADMIN"]\n["no-new-privileges:true"]\n"none"\n{"none":{}}\n';

describe("lireEntree et entreePermise", () => {
  it.each([
    ["aucune capacité", 'false\nnull\nnull\n"none"\n{"none":{}}', { network: false, noNewPrivileges: false }],
    [
      "NET_ADMIN, :true",
      'false\n["NET_ADMIN"]\n["no-new-privileges:true"]\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: true },
    ],
    [
      "NET_ADMIN, nue",
      'false\n["NET_ADMIN"]\n["no-new-privileges"]\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: true },
    ],
    [
      "NET_ADMIN, =true",
      'false\n["NET_ADMIN"]\n["no-new-privileges=true"]\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: true },
    ],
    [
      "NET_ADMIN, :false",
      'false\n["NET_ADMIN"]\n["no-new-privileges:false"]\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: false },
    ],
    [
      "NET_ADMIN, sans option",
      'false\n["NET_ADMIN"]\nnull\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: false },
    ],
    [
      "la dernière option l'emporte (refus)",
      'false\n["NET_ADMIN"]\n["no-new-privileges:true","no-new-privileges:false"]\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: false },
    ],
    [
      "la dernière option l'emporte (accord)",
      'false\n["NET_ADMIN"]\n["no-new-privileges:false","no-new-privileges:true"]\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: true },
    ],
    [
      "CAP_NET_ADMIN",
      'false\n["cap_net_admin"]\n[]\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: false },
    ],
    ["ALL", 'false\n["ALL"]\n[]\n"none"\n{"none":{}}', { network: true, noNewPrivileges: false }],
    [
      "réseau à lui",
      'false\nnull\nnull\n"elpis-sandbox"\n{"elpis-sandbox":{}}',
      { network: true, noNewPrivileges: false },
    ],
    [
      "privilégié",
      'true\nnull\n["no-new-privileges:true"]\n"none"\n{"none":{}}',
      { network: true, noNewPrivileges: true },
    ],
    [
      "autre capacité",
      'false\n["CHOWN","NET_BIND_SERVICE"]\n["seccomp=x"]\n"none"\n{"none":{}}',
      { network: false, noNewPrivileges: false },
    ],
  ])("%s", (_nom, sortie, attendu) => {
    expect(readEntry(sortie)).toEqual(attendu);
  });

  it.each([
    ["vide", ""],
    ["trois lignes", "false\nnull\nnull"],
    ["quatre lignes", 'false\nnull\nnull\n"none"'],
    ["pas du JSON", 'false\nnull\n[boum\n"none"'],
    ["première ligne non booléenne", '"false"\nnull\nnull\n"none"'],
    ["réseau non dit", "false\nnull\nnull\nnull"],
  ])("illisible (%s) : null, entrée refusée", (_nom, sortie) => {
    expect(readEntry(sortie)).toBeNull();
    expect(isEntryAllowed(sortie, "10001:10001")).toBe(false);
    expect(isEntryAllowed(sortie, null)).toBe(false);
  });

  it("conteneur qui a un réseau ou peut y toucher : aucune entrée, ni du compte ni de l'hôte", () => {
    const deja = ["bridge", "host", "elpis-sandbox"].map((r) => SANS.replace('"none"', `"${r}"`));
    for (const entree of [NET_AVEC_GAIN, NET_SANS_GAIN, 'true\nnull\nnull\n"none"\n{"none":{}}', ...deja])
      for (const u of ["10001:10001", "0:0", "1:1", null]) expect(isEntryAllowed(entree, u)).toBe(false);
  });

  it("conteneur ordinaire : tous les exec_user et l'étape root de l'hôte passent", () => {
    for (const u of ["10001:10001", "0:0", "root:root", ":1", null])
      expect(isEntryAllowed(SANS, u)).toBe(true);
  });
});

describe("garde de l'entrée du conteneur", () => {
  const inspections = (cli: FauxCli): unknown[][] => cli.appels.filter((a) => a.includes(ENTRY_FORMAT));
  const racines = (cli: FauxCli): unknown[][] => cli.appels.filter((a) => a[0] === "exec" && a[1] === "-u");

  function bacRefuse(entree: string) {
    const r = bacEnMarche();
    r.cli.entree = [0, Buffer.from(entree), Buffer.alloc(0)];
    return r;
  }

  it("startAgent, startBrowser, stopBrowser, exec, purge : refus, aucun exec n'atteint docker", async () => {
    for (const appel of [
      (sb: UserSandbox) => sb.startAgent(),
      (sb: UserSandbox) => sb.startAgent(true),
      (sb: UserSandbox) => sb.startBrowser(1, ["s", "r"]),
      (sb: UserSandbox) => sb.stopBrowser(),
      (sb: UserSandbox) => sb.exec(["id"]),
      (sb: UserSandbox) => sb.purge(),
    ]) {
      const { sb, cli } = bacRefuse(NET_SANS_GAIN);
      await expect(appel(sb)).rejects.toThrow(A_RELANCER);
      await expect(appel(sb)).rejects.toBeInstanceOf(ExecError);
      expect(cli.appels.filter((a) => a[0] === "exec")).toEqual([]);
      expect(cli.lances).toEqual([]);
    }
  });

  it("réconciliation des droits : refus journalisé, le sh root ne part pas", async () => {
    const { sb, cli } = bacRefuse(NET_SANS_GAIN);
    await sb.ensureRunning();
    expect(racines(cli)).toEqual([]);
    expect(inspections(cli)).toHaveLength(1);
  });

  it("inspection en échec ou illisible : refus", async () => {
    const { sb, cli } = bacEnMarche();
    cli.entree = [1, Buffer.alloc(0), Buffer.from("boum")];
    await expect(sb.exec(["id"])).rejects.toThrow(A_RELANCER);
    cli.entree = [0, Buffer.alloc(0), Buffer.alloc(0)];
    await expect(sb.exec(["id"])).rejects.toThrow(A_RELANCER);
  });

  it("verdict demandé une fois pour deux exec, puis de nouveau après stop() et destroy()", async () => {
    const { sb, cli } = bacEnMarche();
    await sb.exec(["id"]);
    await sb.exec(["id"]);
    // options lues une seule fois, pour l'étape root comme pour le compte
    expect(inspections(cli)).toHaveLength(1);
    await sb.stop();
    await sb.exec(["id"]);
    expect(inspections(cli)).toHaveLength(2);
    await sb.destroy();
    await sb.exec(["id"]);
    expect(inspections(cli)).toHaveLength(3);
  });

  it("exec_user 0:0 : l'utilisateur de l'image dans un conteneur durci, tel quel sinon ; root:root : toujours l'utilisateur de l'image", async () => {
    const utilisateur = (lances: readonly (readonly string[])[]): string | undefined => {
      const a = lances.find((x) => x[1] === "exec" && x.includes("id"));
      return a?.[a.indexOf("--user") + 1];
    };
    for (const u of ["0:0", "root:root"]) {
      const durci = bacEnMarche({ ...SANS_SUDO, exec_user: u });
      durci.cli.entree = [0, Buffer.from(SANS_GAIN), Buffer.alloc(0)];
      expect((await durci.sb.exec(["id"])).returncode).toBe(0);
      expect(utilisateur(durci.cli.lances)).toBe("10001:10001");
      const libre = bacEnMarche({ exec_user: u });
      expect((await libre.sb.exec(["id"])).returncode).toBe(0);
      expect(utilisateur(libre.cli.lances)).toBe(u === "0:0" ? u : "10001:10001");
    }
  });

  it("utilisateur d'un conteneur durci : un UID ordinaire gardé, root ou un nom remplacés par celui de l'image", () => {
    expect(["10002:10002", "0:0", "00:0", "root:root", "1000"].map(hardenedUser)).toEqual([
      "10002:10002",
      "10001:10001",
      "10001:10001",
      "10001:10001",
      "10001:10001",
    ]);
  });

  it("inspection des options illisible : conteneur gardé, relu plus tard", async () => {
    const { sb } = bacDe({}, [
      { motif: ["~ExitCode"], out: "0|false" },
      { motif: ["container", "inspect"], out: `abc|/${CONTENEUR}|true|elpis/sandbox:1.8.1|d\n` },
      { motif: ["~.Mounts"], out: `${travail}\n` },
      { motif: ["~elpis.spec"], rc: 1, err: "timeout" },
    ]);
    await sb.ensureRunning();
    expect(sb.configVerified).toBe(false);
  });

  it("réglages changés : options relues et entrées revérifiées au prochain usage", () => {
    const sb = bacEnMarche().sb;
    sb.configVerified = true;
    sb.forgetChecks();
    expect([sb.configVerified, sb.configRetryAt]).toEqual([false, 0]);
  });

  describe("recréation reportée (image absente)", () => {
    const image = async (nom: string): Promise<ImageLoadState> => ({
      status: "not_found",
      image: nom,
      started_at: null,
      finished_at: null,
      archive_path: null,
      error: "archive introuvable",
      progress_msg: "x",
    });
    function bacPerime(regles: Regle[] = []) {
      const cli = new FauxCli([
        ...regles,
        { motif: ["~.Mounts"], out: `${travail}\n` },
        { motif: ["~ExitCode"], out: "0|false" },
        { motif: ["~elpis.spec"], out: "5|elpis/sandbox:1.6.0" },
        { motif: ["image", "inspect"], rc: 1 },
      ]);
      const cfg = sandboxConfigOf({});
      return { sb: new UserSandbox(1, "alice", travail, cfg, { cli, loadImage: image }), cli };
    }

    it("conteneur arrêté : refus avec le texte de la recréation reportée, jamais de docker start", async () => {
      const { sb, cli } = bacPerime();
      const arrete = { exists: true, running: false, container_name: CONTENEUR } as EtatBac;
      await expect(sb.ensureRunningLocked(arrete)).rejects.toThrow("missing");
      expect(sb.deferredRecreation).toContain("missing");
      expect(cli.appels.filter((a) => a[0] === "start")).toEqual([]);
    });

    it("conteneur en marche : refus avant toute étape dans le conteneur, réseau compris", async () => {
      const { sb, cli } = bacPerime([
        { motif: ["container", "inspect"], out: `abc|/${CONTENEUR}|true|elpis/sandbox:1.6.0|d\n` },
      ]);
      await expect(sb.ensureRunning()).rejects.toThrow("missing");
      await expect(sb.exec(["id"])).rejects.toThrow("missing");
      expect(cli.appels.filter((a) => a[0] === "exec" || a[0] === "run")).toEqual([]);
      expect(cli.lances).toEqual([]);
    });
  });
});

it("the proxy reaches the folder of the sockets whatever the umask of the host", () => {
  const { sb } = bacEnMarche();
  const before = process.umask(0o027);
  try {
    const folder = path.dirname(sb.relaySocket("egress.sock"));
    const modes = [path.dirname(folder), folder].map((d) => (statSync(d).mode & 0o7777).toString(8));
    expect(modes).toEqual(["755", "1777"]);
  } finally {
    process.umask(before);
  }
});

describe("container whose forwarder cannot start", () => {
  it("stays usable without network, the reason in the log of the host", async () => {
    const warned: string[] = [];
    brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warned.push(a.join(" ")) }));
    const file = path.join(tmp, "config.json");
    writeFileSync(file, JSON.stringify({ executors: { network_profiles: PROFILS } }));
    const undo = overrideConfig({ CONFIG_JSON_PATH: file });
    setProfileSource(async () => "open");
    closeNetwork(); // nothing left of what another test read
    mkdirSync(path.join(tmp, "sb", "alice", ".elpis-agent"));
    const undoProxy = await proxyWithoutContainer();
    const { sb } = bacEnMarche({}, [{ motif: ["~egress.py serve"], rc: 126, err: "python3: not found" }]);
    try {
      expect((await sb.ensureRunning()).running).toBe(true);
      expect(await networkInPlace(1)).toBe(false);
      expect(warned.join("\n")).toContain("exec serve: python3: not found");
      expect(await sb.resumeNetwork()).toBe(true);
    } finally {
      closeNetwork();
      undoProxy();
      setProfileSource(async () => null);
      undo();
      brancherJournal(null);
    }
  });
});

describe("network of a container left running", () => {
  it("a stopped container is told apart from a Docker that does not answer", async () => {
    const resume = (inspect: Omit<Regle, "motif">): Promise<boolean> => {
      const cli = new FauxCli([{ motif: ["container", "inspect"], ...inspect }]);
      return new UserSandbox(1, "alice", travail, sandboxConfigOf({}), { cli }).resumeNetwork();
    };
    expect(await resume({ out: `abc|/${CONTENEUR}|false|elpis/sandbox:1.8.1|d\n` })).toBe(false);
    expect(await resume({ rc: 1, err: `Error response from daemon: No such container: ${CONTENEUR}` })).toBe(
      false,
    );
    await expect(resume({ rc: 124, err: "docker call timeout" })).rejects.toThrow("docker call timeout");
  });
});

describe("containers of this instance: docker faked", () => {
  /** Fake `docker`: `ps` gives these containers (name, folder of the sandboxes, labels), each call is written down; the one named `stuck` does not stop. */
  function fakeDocker(containers: [string, string, ...string[]][], code = 0): () => string[] {
    const bin = path.join(tmp, "bin");
    mkdirSync(bin, { recursive: true });
    const calls = path.join(tmp, "calls");
    const ps = containers.map(([name, root, ...labels]) =>
      [`/opt/agent,${root}/x/work`, `elpis-sb-${name}`, ...labels].join("\\t"),
    );
    writeFileSync(
      path.join(bin, "docker"),
      `#!/bin/sh\necho "$@" >> "${calls}"\n[ "$1" = ps ] || { [ "$4" != elpis-sb-stuck ]; exit; }\nprintf '${ps.map((l) => `${l}\\n`).join("")}'\nexit ${code}\n`,
      { mode: 0o755 },
    );
    vi.stubEnv("PATH", bin);
    return () => readFileSync(calls, "utf8").split("\n").filter(Boolean);
  }
  const bacs = (): string => path.join(tmp, "sb");

  it("stops those of a former spec, and those not hardened once sudo is refused; never those of another instance", async () => {
    const calls = fakeDocker([
      ["old", bacs(), "6", "1"],
      ["unknown", bacs(), "", ""],
      ["plain", bacs(), RUN_SPEC, "0"],
      ["hardened", bacs(), RUN_SPEC, "1"],
      ["other", "/srv/other", "6", ""],
    ]);
    const stopped = (): string[] =>
      calls()
        .flatMap((c) => /^stop -t 5 elpis-sb-(.*)$/u.exec(c)?.[1] ?? [])
        .sort();
    await stopOutdated(bacs(), true);
    expect(stopped()).toEqual(["old", "unknown"]);
    await stopOutdated(bacs(), false);
    expect(stopped()).toEqual(["old", "old", "plain", "unknown", "unknown"]);
  });

  it("one that does not stop is told, once the others are stopped", async () => {
    const calls = fakeDocker(["stuck", "old"].map((name) => [name, bacs(), "6", "1"]));
    await expect(stopOutdated(bacs(), true)).rejects.toThrow("still running: elpis-sb-stuck");
    expect(calls()).toContain("stop -t 5 elpis-sb-old");
  });

  it("accounts left running: those of up-to-date containers", async () => {
    const calls = fakeDocker([
      ["a", bacs(), "3"],
      ["b", bacs(), "4"],
      ["other", "/srv/other", "5"],
      ["odd", bacs(), ""],
    ]);
    expect(await runningAccounts(bacs())).toEqual([3, 4]);
    expect(calls()[0]).toBe(
      `ps --no-trunc --filter label=elpis.spec=${RUN_SPEC} --filter label=elpis.entry=${startScriptFingerprint()} ` +
        `--format {{.Mounts}}\t{{.Names}}\t{{.Label "elpis.user_id"}}`,
    );
  });

  it("Docker absent: none; silent: throws", async () => {
    fakeDocker([["a", bacs(), "6"]], 1);
    for (const list of [stopOutdated, runningAccounts])
      await expect(list(bacs())).rejects.toThrow("docker ps failed");
    vi.stubEnv("PATH", path.join(tmp, "none"));
    expect([await stopOutdated(bacs()), await runningAccounts(bacs())]).toEqual([undefined, []]);
  });
});

describe("script de démarrage et étiquette elpis.entry", () => {
  const argvDe = (): string[] => bacDe().sb.buildRunArgs();

  it("entry point right after --no-healthcheck; image, start script without the image's environment, then sleep infinity at the end", () => {
    const argv = argvDe();
    expect(argv.slice(argv.indexOf("--no-healthcheck"), argv.indexOf("--no-healthcheck") + 3)).toEqual([
      "--no-healthcheck",
      "--entrypoint",
      "/usr/bin/env",
    ]);
    expect(argv.slice(-7)).toEqual([
      expect.stringMatching(/^elpis\/sandbox:/u),
      "-i",
      `PATH=${SYSTEME}`,
      "/bin/sh",
      START_SCRIPT,
      "sleep",
      "infinity",
    ]);
    expect(START_SCRIPT).toBe("/opt/elpis/agent/start.sh");
  });

  it("étiquette elpis.entry juste après elpis.agent, valeur = empreinte du script", () => {
    const argv = argvDe();
    const i = argv.findIndex((a) => a.startsWith("elpis.agent="));
    expect(argv.slice(i + 1, i + 3)).toEqual(["--label", `elpis.entry=${startScriptFingerprint()}`]);
    expect(startScriptFingerprint()).toMatch(/^[0-9a-f]{12}$/u);
  });

  it.each(["start.sh", "egress.py"])(
    "l'empreinte suit le CONTENU de %s et lève si le fichier manque",
    (nom) => {
      const f = path.join(tmp, "agent", nom);
      const contenu = readFileSync(f, "utf8");
      const avant = startScriptFingerprint();
      writeFileSync(f, `${contenu}exit 1\n`);
      expect(startScriptFingerprint()).not.toBe(avant);
      writeFileSync(f, contenu);
      expect(startScriptFingerprint()).toBe(avant);
      rmSync(f);
      expect(() => startScriptFingerprint()).toThrow();
    },
  );

  describe("configMatches et étiquette elpis.entry", () => {
    function bacAvec(entree: string, durci = "0", executors: Record<string, unknown> = {}) {
      const { sb } = bacDe(executors);
      const options = `${RUN_SPEC}|${sb.cfg.image}|${agentFingerprint()}|${entree}|${durci}|${sb.accountUser()}\n`;
      return bacDe(executors, [{ motif: ["~elpis.spec"], out: options }]).sb;
    }
    it("étiquette à jour : conforme ; différente ou vide : recréation", async () => {
      expect(await bacAvec(startScriptFingerprint()).configMatches()).toBe(true);
      expect(await bacAvec("0123456789ab").configMatches()).toBe(false);
      expect(await bacAvec("").configMatches()).toBe(false);
    });

    it("étiquette elpis.durci : 1 attendu quand sudo est refusé, 0 sinon", async () => {
      const e = startScriptFingerprint();
      expect(await bacAvec(e, "1", SANS_SUDO).configMatches()).toBe(true);
      expect(await bacAvec(e, "0", SANS_SUDO).configMatches()).toBe(false);
      expect(await bacAvec(e, "", SANS_SUDO).configMatches()).toBe(false);
      expect(await bacAvec(e, "1").configMatches()).toBe(false);
    });

    it("profil réseau changé : le conteneur reste le même", async () => {
      const e = startScriptFingerprint();
      expect(await bacAvec(e, "0", { network_profiles: PROFILS }).configMatches()).toBe(true);
    });
  });
});

describe("script de démarrage illisible, reconfiguration, profils", () => {
  const SOBRE = "The sandbox cannot start. Ask your administrator.";

  it("script manquant : ExecError sobre (sans chemin) de buildRunArgs et de configMatches", async () => {
    const { sb } = bacEnMarche();
    rmSync(path.join(tmp, "agent", "start.sh"));
    expect(() => sb.buildRunArgs()).toThrow(SOBRE);
    expect(() => sb.buildRunArgs()).toThrow(ExecError);
    await expect(sb.configMatches()).rejects.toThrow(SOBRE);
    await expect(sb.configMatches()).rejects.toBeInstanceOf(ExecError);
    try {
      sb.buildRunArgs();
    } catch (e) {
      expect((e as Error).message).not.toContain(tmp);
    }
  });

  it("reconcileConfig rejeté par une erreur autre qu'une annulation : configVerified revient à faux", async () => {
    const { sb } = bacEnMarche();
    rmSync(path.join(tmp, "agent", "start.sh"));
    sb.mountVerified = true;
    sb.modesVerified = true;
    await expect(sb.ensureRunning()).rejects.toThrow(SOBRE);
    expect(sb.configVerified).toBe(false);
  });

  const web = (p: Record<string, unknown>) =>
    profilReseauDepuis({ id: "web", name: "W", mode: "allowlist_ip", ...p }, (m) => avis.push(m));
  let avis: string[] = [];
  beforeEach(() => {
    avis = [];
  });

  it.each([[[0]], [[70000]], [["443/tcp"]], [[0, 70000]]])(
    "ports asked %j and none valid: no network rather than every port, one warning",
    (ports) => {
      for (const mode of ["allowlist_ip", "bridge"])
        expect(web({ ips: ["10.0.0.5"], mode, ports })).toMatchObject({ mode: "none", ports: [] });
      expect(new Set(avis.filter((a) => a.includes("no valid port")))).toEqual(
        new Set(['network profile "web": no valid port, no network']),
      );
    },
  );

  it("un port valide parmi d'autres : seul l'invalide est retiré, destinations gardées", () => {
    const p = web({ ips: ["10.0.0.5"], domains: ["pypi.org"], ports: [443, 70000] });
    expect([p.ips, p.domains, p.ports]).toEqual([["10.0.0.5"], ["pypi.org"], [443]]);
    expect(avis).toEqual([]);
  });

  it("aucun port demandé : toutes les destinations gardées, pas d'avertissement", () => {
    const p = web({ ips: ["10.0.0.5"], domains: ["pypi.org"] });
    expect([p.ips, p.domains, p.ports]).toEqual([["10.0.0.5"], ["pypi.org"], []]);
    expect(avis).toEqual([]);
  });

  it("unknown mode: no network; the two settings from before the profiles open nothing", () => {
    expect(web({ ips: ["10.0.0.5"], mode: "anything" }).mode).toBe("none");
    const before = { network_mode: "bridge", network_allowlist: ["10.0.0.0/24"] };
    expect(configBacDepuis(executorsSection(before)).network_profiles.map((p) => [p.id, p.mode])).toEqual([
      ["isolated", "none"],
    ]);
  });
});

describe("conteneur durci (sudo refusé)", () => {
  const argvDe = (executors: Record<string, unknown> = {}): string[] => bacDe(executors).sb.buildRunArgs();
  const caps = (argv: string[]): string[] => argv.filter((a, i) => argv[i - 1] === "--cap-add");
  const tmpfs = (argv: string[]): string[] => argv.filter((a, i) => argv[i - 1] === "--tmpfs");

  it("six capacités, racine en lecture seule, tmpfs, étiquette elpis.durci=1", () => {
    const argv = argvDe(SANS_SUDO);
    expect(caps(argv)).toEqual(["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETUID", "SETGID", "KILL"]);
    for (const absente of ["FSETID", "AUDIT_WRITE", "NET_BIND_SERVICE"]) expect(argv).not.toContain(absente);
    expect(argv).toContain("--read-only");
    expect(tmpfs(argv)).toEqual([
      "/tmp:rw,exec,nosuid,nodev,size=1024m,mode=1777",
      "/var/tmp:rw,nosuid,nodev,size=64m,mode=1777",
      "/home/elpis:rw,nosuid,nodev,size=64m,mode=0700,uid=10001,gid=10001",
      "/run:rw,size=10m,mode=755",
    ]);
    expect(argv).toContain("elpis.durci=1");
    expect(argv).toContain("no-new-privileges:true");
  });

  it("/tmp : la moitié de la mémoire du bac, au moins 64 Mo", () => {
    const petit = argvDe({ ...SANS_SUDO, limits: { memory_mb: 100 } });
    expect(tmpfs(petit)[0]).toBe("/tmp:rw,exec,nosuid,nodev,size=64m,mode=1777");
    const grand = argvDe({ ...SANS_SUDO, limits: { memory_mb: 4096 } });
    expect(tmpfs(grand)[0]).toBe("/tmp:rw,exec,nosuid,nodev,size=2048m,mode=1777");
  });

  it("sudo permis : neuf capacités, racine inscriptible, elpis.durci=0", () => {
    const argv = argvDe();
    expect(caps(argv)).toEqual(CAPABILITIES_SUDO);
    expect(caps(argv)).toHaveLength(9);
    expect(argv).not.toContain("--read-only");
    expect(tmpfs(argv)).toEqual(["/run:rw,size=10m,mode=755"]);
    expect(argv).toContain("elpis.durci=0");
  });

  it("garde d'entrée : jamais d'entrée du compte en root dans un conteneur sans gain de privilèges", () => {
    const sansReseau = 'false\nnull\n["no-new-privileges:true"]\n"none"\n{"none":{}}';
    expect(isEntryAllowed(sansReseau, "10001:10001")).toBe(true);
    for (const u of ["0:0", "root:root", "00:1", ":1", "10001"])
      expect(isEntryAllowed(sansReseau, u)).toBe(false);
    expect(isEntryAllowed(sansReseau, null)).toBe(true);
    // sans no-new-privileges et sans réseau : toujours permis, comme avant
    expect(isEntryAllowed(SANS, "0:0")).toBe(true);
  });
});

describe("sudo refusé : réglage allow_sudo", () => {
  const lire = (executors: unknown): { sudo: boolean; avis: string[]; execUser: string } => {
    const avis: string[] = [];
    const cfg = configBacDepuis(executorsSection(executors), (m) => avis.push(m));
    return { sudo: cfg.allow_sudo, avis, execUser: cfg.exec_user };
  };

  it("absent ou true : sudo permis, sans avertissement", () => {
    for (const e of [{}, { allow_sudo: true }]) expect(lire(e)).toMatchObject({ sudo: true, avis: [] });
  });

  it("false : sudo refusé, sans avertissement", () => {
    expect(lire({ allow_sudo: false })).toMatchObject({ sudo: false, avis: [] });
  });

  it.each([
    ["true", true],
    [1, true],
    ["false", false],
    [0, false],
    [null, false],
  ])("value %j read as a config.json boolean: sudo %s", (valeur, sudo) => {
    expect(lire({ allow_sudo: valeur })).toMatchObject({ sudo, avis: [] });
  });

  it.each([[""], [" "], [[]], [{}], ["abc"], [5]])(
    "value %j not a boolean: sudo refused, the key named",
    (valeur) => {
      const { file, fallbacks } = parseConfigFile({ executors: { allow_sudo: valeur } });
      expect(configBacDepuis(file.executors, () => undefined).allow_sudo).toBe(false);
      expect(fallbacks).toEqual([
        { path: "executors.allow_sudo", reason: "expected a boolean", restrictive: true },
      ]);
    },
  );

  it("exec_user : numérique seulement ; root refusé quand sudo l'est, avec avertissement", () => {
    expect(lire({ exec_user: "2000:3000" })).toMatchObject({ execUser: "2000:3000", avis: [] });
    expect(lire({ exec_user: "0:0" })).toMatchObject({ execUser: "0:0", avis: [] });
    for (const u of ["root:root", "a b:c", "1000", "1:2:3"]) {
      const r = lire({ exec_user: u });
      expect([u, r.execUser, r.avis.length]).toEqual([u, "10001:10001", 1]);
    }
    const root = lire({ exec_user: "0:0", allow_sudo: false });
    expect(root.execUser).toBe("10001:10001");
    expect(root.avis).toHaveLength(1);
    expect(lire({ exec_user: "00:0", allow_sudo: false }).execUser).toBe("10001:10001");
    expect(lire({ exec_user: "2000:3000", allow_sudo: false }).execUser).toBe("2000:3000");
  });
});

describe("sudo refusé : entrées des conteneurs durcis", () => {
  it.each([true, false])("sudo permis %s : durci selon ce seul réglage", (allow_sudo) => {
    const { sb } = bacDe({ allow_sudo, network_profiles: PROFILS });
    expect(sb.hardened).toBe(!allow_sudo);
    const argv = sb.buildRunArgs();
    expect(argv).toContain(`elpis.durci=${allow_sudo ? 0 : 1}`);
    expect(argv.includes("--read-only")).toBe(!allow_sudo);
    expect(sb.accountUser()).toBe("10001:10001");
  });

  it("entreePermise : conteneur durci attendu sans no-new-privileges refusé pour le compte, étape root de l'hôte inchangée", () => {
    expect(isEntryAllowed(SANS, "10001:10001", true)).toBe(false);
    expect(isEntryAllowed(SANS, "10001:10001", false)).toBe(true);
    expect(isEntryAllowed(SANS, "10001:10001")).toBe(true);
    expect(isEntryAllowed(SANS, null, true)).toBe(true);
    const gain = 'false\nnull\n["no-new-privileges:true"]\n"none"\n{"none":{}}';
    expect(isEntryAllowed(gain, "10001:10001", true)).toBe(true);
    expect(isEntryAllowed(gain, "0:0", true)).toBe(false);
    expect(isEntryAllowed(NET_SANS_GAIN, "10001:10001", true)).toBe(false);
    expect(isEntryAllowed("unreadable", "10001:10001", true)).toBe(false);
  });

  it("entrées du compte : sans no-new-privileges refusées quand sudo l'est, acceptées sinon", async () => {
    const refus = bacEnMarche(SANS_SUDO);
    await expect(refus.sb.exec(["id"])).rejects.toThrow(A_RELANCER);
    expect(refus.cli.lances).toEqual([]);
    const ok = bacEnMarche(SANS_SUDO);
    ok.cli.entree = [
      0,
      Buffer.from('false\nnull\n["no-new-privileges:true"]\n"none"\n{"none":{}}\n'),
      Buffer.alloc(0),
    ];
    expect((await ok.sb.exec(["id"])).returncode).toBe(0);
    const libre = bacEnMarche();
    expect((await libre.sb.exec(["id"])).returncode).toBe(0);
  });
});

describe("réglages suivis par un conteneur vérifié", () => {
  const inspectionsOptions = (cli: FauxCli): number =>
    cli.appels.filter((a) => a.join(" ").includes("elpis.spec")).length;
  const etapesRoot = (cli: FauxCli): number =>
    cli.appels.filter((a) => a[0] === "exec" && a[1] === "-u").length;

  async function bacVerifie() {
    const { sb, cli } = bacEnMarche();
    await sb.ensureRunning();
    return { sb, cli };
  }

  it("rien ne change : aucune revérification au prochain usage", async () => {
    const { sb, cli } = await bacVerifie();
    const [options, root] = [inspectionsOptions(cli), etapesRoot(cli)];
    expect(options).toBeGreaterThan(0);
    await sb.ensureRunning();
    await sb.ensureRunning();
    expect([inspectionsOptions(cli), etapesRoot(cli)]).toEqual([options, root]);
  });

  it.each([
    ["allow_sudo", (sb: UserSandbox) => void (sb.cfg = { ...sb.cfg, allow_sudo: false })],
    ["image", (sb: UserSandbox) => void (sb.cfg = { ...sb.cfg, image: "elpis/sandbox:autre" })],
    ["exec_user", (sb: UserSandbox) => void (sb.cfg = { ...sb.cfg, exec_user: "2000:3000" })],
  ])("%s changé : options et droits de /work revérifiés au prochain ensureRunning", async (_nom, change) => {
    const { sb, cli } = await bacVerifie();
    const [options, root] = [inspectionsOptions(cli), etapesRoot(cli)];
    change(sb);
    await Promise.allSettled([sb.ensureRunning()]);
    expect(inspectionsOptions(cli)).toBeGreaterThan(options);
    expect(etapesRoot(cli)).toBeGreaterThan(root);
  });

  it("oublierVerifications : options, droits de /work et verdicts d'entrée oubliés", async () => {
    const { sb, cli } = bacEnMarche();
    await sb.exec(["id"]);
    expect([sb.configVerified, sb.modesVerified]).toEqual([true, true]);
    sb.forgetChecks();
    expect([sb.configVerified, sb.modesVerified, sb.configRetryAt]).toEqual([false, false, 0]);
    const avant = cli.appels.filter((a) => a.includes(ENTRY_FORMAT)).length;
    await sb.exec(["id"]);
    expect(cli.appels.filter((a) => a.includes(ENTRY_FORMAT)).length).toBeGreaterThan(avant);
  });
});
