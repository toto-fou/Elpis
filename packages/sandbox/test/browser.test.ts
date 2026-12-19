// SPDX-License-Identifier: MIT
/** packages/sandbox/test/browser.test.ts — browser in each account's sandbox: mounts and label when the browser is installed, recreation on change, start under its own account with tokens passed on standard input, working folder, stop. */
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  agentDir,
  BROWSER_DATA,
  BROWSER_USER,
  browserFingerprint,
  BROWSER_MOUNTS,
  browserMounts,
  browserMountSources,
  sandboxAdminConfigDepuis,
  BROWSER_START_SCRIPT,
  UserSandbox,
} from "../src/index";
import { ENTREE_ROOT, PATH_SYSTEME, RUN_SPEC, UTILISATEUR_IMAGE } from "../src/durcissement";
import { empreinteDemarrage } from "../src/montages";
import { dossierTemporaire, FauxCli } from "./aides";
import { executorsSection } from "../src/test";

const [tmp, cleanup] = dossierTemporaire("bac-nav-");

beforeAll(() => {
  for (const d of [
    "service/node_modules",
    "service/cookies",
    "service/test",
    "service/src",
    "service/dist",
    "node/bin",
    "pw",
  ])
    mkdirSync(path.join(tmp, d), { recursive: true });
  writeFileSync(path.join(tmp, "node/bin/node"), "");
  for (const f of [
    "dist/main.mjs",
    "dist/main.mjs.map",
    "src/main.ts",
    "server.js",
    "package.json",
    "package-lock.json",
    ".token",
    "cookies/state_x.json",
  ])
    writeFileSync(path.join(tmp, "service", f), "x");
  Object.assign(browserMountSources, {
    service: path.join(tmp, "service"),
    node: path.join(tmp, "node"),
    playwright: path.join(tmp, "pw"),
  });
});

afterAll(() => {
  Object.assign(browserMountSources, { service: null, node: null, playwright: null });
  cleanup();
});

describe("sandbox container", () => {
  it("read-only mounts and the elpis.browser label", () => {
    const sb = new UserSandbox(
      1,
      "alice",
      path.join(tmp, "a", "work"),
      sandboxAdminConfigDepuis(executorsSection({})),
      null,
      {
        cli: new FauxCli(),
      },
    );
    const runArgs = sb.buildRunArgs(sb.networkProfile);
    for (const dst of [
      BROWSER_MOUNTS.bundle,
      BROWSER_MOUNTS.modules,
      BROWSER_MOUNTS.node,
      BROWSER_MOUNTS.playwright,
    ])
      expect(runArgs).toContain(runArgs.find((x) => x.endsWith(`:${dst}:ro`)));
    expect(runArgs).toContain(`elpis.browser=${browserFingerprint()}`);
    expect(browserFingerprint()).toMatch(/^[0-9a-f]{12}$/u);
    expect(runArgs.slice(-4)).toEqual([
      "elpis/sandbox:1.8.0",
      "/opt/elpis/agent/demarrage.sh",
      "sleep",
      "infinity",
    ]);
  });

  it("only the service bundle is mounted: not its sources, data, tokens or other folders; a replaced bundle changes the fingerprint", () => {
    const m = (browserMounts() ?? []).filter((x) => x !== "-v");
    const service = m.filter((x) => x.includes(`:${BROWSER_MOUNTS.service}/`)).map((x) => x.split(":")[1]);
    expect(service.sort()).toEqual(
      ["dist/main.mjs", "node_modules"].map((f) => `${BROWSER_MOUNTS.service}/${f}`),
    );
    expect(m.some((x) => x.split(":")[1] === BROWSER_MOUNTS.service)).toBe(false);
    expect(m.join(" ")).not.toMatch(/cookies|\.token|package|\/test|\/src|server\.js|\.map/u);
    const before = browserFingerprint();
    const f = path.join(tmp, "service", "dist", "main.mjs");
    writeFileSync(`${f}.neuf`, "y");
    renameSync(`${f}.neuf`, f);
    expect(browserFingerprint()).not.toBe(before);
  });

  it("browser not installed (no Playwright cache): no mount, no label", () => {
    browserMountSources.playwright = path.join(tmp, "absent");
    try {
      expect(browserMounts()).toBeNull();
      expect(browserFingerprint()).toBe("");
      const sb = new UserSandbox(
        1,
        "alice",
        path.join(tmp, "a", "work"),
        sandboxAdminConfigDepuis(executorsSection({})),
        null,
        {
          cli: new FauxCli(),
        },
      );
      expect(sb.buildRunArgs(sb.networkProfile).join(" ")).not.toMatch(
        /\/opt\/elpis\/(browser-service|node|ms-playwright)|elpis\.browser/u,
      );
    } finally {
      browserMountSources.playwright = path.join(tmp, "pw");
    }
  });

  it("label missing or old: recreated; up to date, or browser not installed (label not read): container kept", async () => {
    const cli = (browserLabel: string): FauxCli =>
      new FauxCli([
        {
          motif: ["inspect", "~elpis.browser"],
          out: `|${RUN_SPEC}|elpis/sandbox:1.8.0||${empreinteDemarrage()}|0|${UTILISATEUR_IMAGE}|${browserLabel}\n`,
        },
        {
          motif: ["inspect"],
          out: `|${RUN_SPEC}|elpis/sandbox:1.8.0||${empreinteDemarrage()}|0|${UTILISATEUR_IMAGE}\n`,
        },
      ]);
    const sb = (browserLabel: string): UserSandbox =>
      new UserSandbox(
        1,
        "alice",
        path.join(tmp, "a", "work"),
        sandboxAdminConfigDepuis(executorsSection({})),
        null,
        {
          cli: cli(browserLabel),
        },
      );
    expect(await sb("<no value>").configMatches()).toBe(false);
    expect(await sb("0123456789ab").configMatches()).toBe(false);
    expect(await sb(browserFingerprint()).configMatches()).toBe(true);
    browserMountSources.playwright = path.join(tmp, "absent");
    try {
      const s = sb("<no value>");
      expect(await s.configMatches()).toBe(true);
      expect(((s.cli as FauxCli).appels[0] ?? []).join(" ")).not.toContain("elpis.browser");
    } finally {
      browserMountSources.playwright = path.join(tmp, "pw");
    }
  });

  it("started under its own account: tokens on standard input only, system PATH, a former socket removed by the host", async () => {
    // The script ends on the name of a file it made under its account.
    const cli = new FauxCli([
      { motif: ["exec", "-i"], out: "certutil: done\n/run/elpis/.browser-1a2b3c4d\n" },
    ]);
    const agent = path.join(tmp, "a", ".elpis-agent");
    mkdirSync(agent, { recursive: true });
    writeFileSync(path.join(agent, "browser.sock"), "left by another account");
    writeFileSync(path.join(agent, ".browser-1a2b3c4d"), "");
    const sb = new UserSandbox(
      1,
      "alice",
      path.join(tmp, "a", "work"),
      sandboxAdminConfigDepuis(executorsSection({})),
      null,
      { cli },
    );
    expect(await sb.startBrowser({ BROWSER_IDLE_EXIT_S: "900" }, ["tok-123", "tok-456"])).toBe(
      process.getuid?.(),
    );
    const args = cli.appels.at(-1) as string[];
    expect(args.slice(0, 8)).toEqual([
      ...["exec", "-i", "--user", "10002:10002"],
      ...["-e", `PATH=${PATH_SYSTEME}`, "-e", "BROWSER_IDLE_EXIT_S=900"],
    ]);
    expect(args).toContain(BROWSER_START_SCRIPT);
    expect(args.join(" ")).not.toMatch(/tok-|\/work/u);
    expect(cli.stdins.at(-1)?.toString()).toBe("tok-123 tok-456\n");
    expect(readdirSync(agent)).toEqual([]);
    await sb.stopBrowser();
    expect((cli.appels.at(-1) as string[]).slice(0, 8)).toEqual(["exec", ...ENTREE_ROOT, sb.containerName]);
    expect((cli.appels.at(-1) as string[]).join(" ")).toContain(`pkill -TERM -f ${BROWSER_MOUNTS.bundle}`);
  });

  it("its working folder: a volume of the container that the start script gives to its account alone", () => {
    const sb = new UserSandbox(
      1,
      "alice",
      path.join(tmp, "a", "work"),
      sandboxAdminConfigDepuis(executorsSection({})),
      null,
      { cli: new FauxCli() },
    );
    const argv = sb.buildRunArgs(sb.networkProfile);
    expect(argv[argv.indexOf(BROWSER_DATA) - 1]).toBe("-v");
    expect(BROWSER_START_SCRIPT).toContain(`cd ${BROWSER_DATA} `);
    expect(BROWSER_START_SCRIPT).not.toContain("/work");
    const start = readFileSync(path.join(agentDir(), "demarrage.sh"), "utf8");
    expect(start).toContain(`chown ${BROWSER_USER} ${BROWSER_DATA}\n    chmod 0700 ${BROWSER_DATA}\n`);
  });

  it("service start: one temporary folder per service, those of gone services removed", () => {
    expect(BROWSER_START_SCRIPT).toContain(
      'for t in tmp/*; do [ -d "$t" ] && [ ! -d "/proc/${t##*/}" ] && rm -rf "$t"; done',
    );
    expect(BROWSER_START_SCRIPT).toContain('export TMPDIR="$PWD/tmp/$$"; mkdir -p "$TMPDIR" && exec ');
  });
});
