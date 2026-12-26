// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/sandbox-command.test.ts — a command run in the sandbox of an account: with the programs of the system, and stopped when it writes without end. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { overrideConfig } from "@elpis/config";
import { bacDuCompte, resetUserSandboxCache } from "@elpis/sandbox";
import { creerFauxDocker } from "@elpis/sandbox/test";
import type { FauxDocker } from "@elpis/sandbox/test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { REGISTRY_SANDBOX } from "../../src/files/common";
import { dossierTemporaire } from "../aides";

let docker: FauxDocker;
let cleanUp: () => void;
let restore: () => void;
beforeEach(async () => {
  let folder: string;
  [folder, cleanUp] = dossierTemporaire("elpis-sandbox-command-");
  docker = creerFauxDocker(path.join(folder, "docker"));
  const file = path.join(docker.bin, "docker");
  const writes = 'case "$*" in *endless*) exec cat /dev/zero ;; *small*) echo said; exit 3 ;; esac';
  writeFileSync(file, readFileSync(file, "utf8").replace("  exec)\n", `  exec)\n    ${writes}\n`));
  vi.stubEnv("PATH", `${docker.bin}${path.delimiter}${process.env["PATH"] ?? ""}`);
  vi.stubEnv("FAUX_DOCKER", docker.etat);
  mkdirSync(path.join(folder, "sandboxes"));
  restore = overrideConfig({ SANDBOX_DIR: path.join(folder, "sandboxes") });
  await bacDuCompte(7, "alice");
});
afterEach(() => {
  resetUserSandboxCache();
  restore();
  vi.unstubAllEnvs();
  cleanUp();
});

it("gives what a command writes and its code, with the programs of the system only", async () => {
  const made = await REGISTRY_SANDBOX.run?.(7, ["small"], Buffer.from("in"));
  expect([made?.code, made?.out.toString()]).toEqual([3, "said\n"]);
  const call = docker.appels().find((line) => line.includes("small"));
  expect(call).toContain("PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
});

it("stops a command that writes without end", async () => {
  const made = REGISTRY_SANDBOX.run?.(7, ["endless"], Buffer.from(""));
  await expect(made).rejects.toThrow("endless writes too much in the sandbox");
}, 30_000);
