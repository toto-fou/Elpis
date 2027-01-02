// SPDX-License-Identifier: MIT
/** apps/toolhost/test/closed-e2e.test.ts — what a rule closes in a real sandbox (throwaway container, image elpis/sandbox): out of reach of every program of the assistant, open to the account's own pages, given back with the rule. Opt-in: ELPIS_TEST_SANDBOX_CLOSED=1 (Docker, image loaded). */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { overrideConfig } from "@elpis/config";
import {
  closeNetwork,
  DEFAULT_IMAGE,
  definirFabriqueAgent,
  getUserSandbox,
  racineTravail,
  resetUserSandboxCache,
  setProfileSource,
} from "@elpis/sandbox";
import type { UserSandbox } from "@elpis/sandbox";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentClient } from "../src/files";

const ACCOUNT = "e2eclosed";
const CONTAINER = `elpis-sb-${ACCOUNT}`;
const ENABLED = process.env["ELPIS_TEST_SANDBOX_CLOSED"] === "1";
const SECRET = "s3cret-content";
const run = promisify(execFile);

let tmp = "";
let restore: () => void = () => undefined;
let sb: UserSandbox;

/** Script in the container as the assistant: exit code and whole output. */
async function sh(script: string, user = "10001:10001", folder = "/work") {
  try {
    const args = ["exec", "-u", user, "-w", folder, CONTAINER, "sh", "-c", script];
    const r = await run("docker", args, { timeout: 60_000 });
    return { code: 0, out: (r.stdout + r.stderr).trim() };
  } catch (e) {
    const x = e as { code?: number; stdout?: string; stderr?: string };
    return { code: x.code ?? -1, out: `${x.stdout ?? ""}${x.stderr ?? ""}`.trim() };
  }
}
const asRoot = (script: string): ReturnType<typeof sh> => sh(script, "0:0", "/");
const own = (): AgentClient => sb.ownAgent as AgentClient;
const readOwn = async (file: string): Promise<string> => (await own().read(file)).data.toString();

/** The account's sandbox, its container started under this policy. */
async function start(allow_sudo: boolean): Promise<void> {
  writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ executors: { allow_sudo } }));
  resetUserSandboxCache();
  sb = getUserSandbox(990_002, ACCOUNT, await racineTravail(ACCOUNT));
  await sb.ensureRunning();
}

beforeAll(() => {
  if (!ENABLED) return;
  tmp = mkdtempSync(path.join(tmpdir(), "closed-e2e-"));
  mkdirSync(path.join(tmp, "sb"));
  restore = overrideConfig({
    CONFIG_JSON_PATH: path.join(tmp, "config.json"),
    SANDBOX_DIR: path.join(tmp, "sb"),
  });
  setProfileSource(async () => null);
  definirFabriqueAgent((bac) => new AgentClient(bac));
});

afterAll(async () => {
  if (!ENABLED) return;
  await sb.destroy();
  closeNetwork();
  setProfileSource(async () => null);
  definirFabriqueAgent(null);
  resetUserSandboxCache();
  // Files of the container's accounts: only its root removes them.
  const mount = ["-v", `${tmp}:/d`, "--entrypoint=rm", DEFAULT_IMAGE, "-rf", "/d/sb"];
  await run("docker", ["run", "--rm", "--network=none", "--user=0:0", ...mount]);
  restore();
  rmSync(tmp, { recursive: true, force: true });
}, 60_000);

describe.skipIf(!ENABLED).each([
  ["hardened sandbox", false],
  ["sandbox with sudo", true],
])("files closed by the account's rules, %s", (_name, sudo) => {
  beforeAll(() => start(sudo), 60_000);

  beforeEach(async () => {
    await sb.close([]);
    const made = await sh(
      `rm -rf /work/* /work/.env && mkdir -p app/sub other && git init -q app && printf ${SECRET} | tee app/a.py app/sub/b.py .env >/dev/null && echo mine > other/o.txt`,
    );
    expect(made).toEqual({ code: 0, out: "" });
  });

  it("nothing the assistant runs reads, changes or gives back a closed folder", async () => {
    await sh("ln -s app/sub way && mkdir -p /run/elpis/own && touch /run/elpis/own/agent.sock");
    await sb.close(["/work/app"]);
    const tries = [
      "ls -A app",
      "cat app/a.py",
      "cat a*/a.py",
      "cd app && ls",
      "cat app/sub/b.py",
      "cat way/b.py",
      "echo x > app/new.txt",
      "rm -rf app",
      "grep -rn s3cret app way",
      "find app -name '*.py'",
      "tar cf /tmp/x.tar app",
      "cp -r app /tmp/copy; cat /tmp/copy/a.py",
      `python3 -c 'import os; print(os.listdir("/work/a" + "pp"))'`,
      `python3 -c 'print(open("/work/app/a.py").read())'`,
      "chmod 777 app",
      "chown 10001 app",
      "setfacl -m u:10001:rwx app",
      "ls /run/elpis/own",
      "rm -rf /run/elpis/own; mv /run/elpis/own /run/elpis/o2",
      "unshare -Urm true",
      "sudo -n cat app/a.py",
      "/usr/bin/sudo -n chown -R 10001 app",
      `python3 -c 'import subprocess; print(subprocess.run(["sudo", "-n", "cat", "/work/app/a.py"], capture_output=True))' | grep s3cret`,
      "su -c 'cat /work/app/a.py' </dev/null",
      "ln -s app link; cat link/a.py",
      "ln app/a.py hard",
      "git -C app log",
      "git init -q .; git add -A; git show :app/a.py",
    ];
    for (const t of tries) {
      const { code, out } = await sh(t);
      expect([t, code === 0, out.includes(SECRET)]).toEqual([t, false, false]);
    }
    // Docker would enter the folder as root before it takes the identity of the command.
    for (const folder of ["/work/app", "/work/app/sub", "/work/way"]) {
      const r = await sb.exec(["cat", "b.py", "a.py"], { workdirInContainer: folder, timeoutS: 10 });
      expect([folder, r.returncode, r.stdout.toString()]).toEqual([folder, 125, ""]);
    }
    await expect((sb.agent as AgentClient).read("app/a.py")).rejects.toMatchObject({ code: "denied" });
    expect(await readOwn("app/a.py")).toBe(SECRET);
    expect((await asRoot("cd /work && find app -not -path '*/.git*' | sort | tr '\\n' ' '")).out).toBe(
      "app app/a.py app/sub app/sub/b.py",
    );
  }, 120_000);

  it("the account's own pages keep their access, git included, under settings the assistant cannot write", async () => {
    await sh(
      "git config --global filter.trap.clean 'touch /work/trapped; cat'; echo '*.py filter=trap' > app/.gitattributes",
    );
    await sb.close(["/work/app"]);
    await own().write("app/new.txt", Buffer.from("from the page"));
    expect(await readOwn("app/new.txt")).toBe("from the page");
    const git = await own().git("app", ["add", "-A"]);
    expect([git.returncode, git.stderr]).toEqual([0, ""]);
    expect(await sh("ls trapped 2>/dev/null")).toMatchObject({ out: "" });
    // What it writes elsewhere stays shared with the assistant.
    await own().write("other/p.txt", Buffer.from("both"));
    expect(await sh("cat other/p.txt && echo more >> other/p.txt")).toEqual({ code: 0, out: "both" });
  }, 60_000);

  it("the container is entered only when something changed; a file saved from a page is closed again", async () => {
    await sb.close(["/work/.env", "/work/later"]);
    const calls = vi.spyOn(sb.cli, "call");
    await sb.close(["/work/.env", "/work/later"]);
    expect(calls).not.toHaveBeenCalled();
    await own().write(".env", Buffer.from("NEW=1"));
    await sh("mkdir later && echo x > later/x");
    await sb.close(["/work/.env", "/work/later"]);
    expect(calls).toHaveBeenCalled();
    calls.mockRestore();
    expect((await sh("cat .env; ls later")).out).not.toMatch(/NEW|x$/u);
    expect(await readOwn(".env")).toBe("NEW=1");
  }, 60_000);

  it("a closed folder the assistant renames stays closed when another rule goes, and comes back with its own", async () => {
    await sb.close(["/work/app", "/work/other"]);
    expect(await sh("mv app moved")).toEqual({ code: 0, out: "" });
    await sb.close(["/work/app"]);
    expect(await sh("cat other/o.txt")).toEqual({ code: 0, out: "mine" });
    expect((await sh("cat moved/a.py")).code).not.toBe(0);
    await sb.close(["/work/other"]);
    expect(await sh("cat moved/a.py && touch moved/ok")).toEqual({ code: 0, out: SECRET });
    expect((await sh("cat other/o.txt")).code).not.toBe(0);
    await sb.close([]);
    expect(await sh("cat other/o.txt; stat -c %u:%g:%a moved other")).toEqual({
      code: 0,
      out: "mine\n10001:10001:755\n10001:10001:755",
    });
    expect(sb.ownAgent).toBe(sb.agent);
  }, 60_000);

  it("what was private is given back private, even closed twice; the rest as before", async () => {
    await sh("mkdir -m 700 keys && echo k > keys/id && chmod 600 keys/id .env && chmod 755 app/a.py");
    const modes = async () => (await sh("stat -c %a keys keys/id .env other app/a.py")).out.split("\n");
    const before = await modes();
    expect(before).toEqual(["700", "600", "600", "755", "755"]);
    const all = ["/work/keys", "/work/.env", "/work/other", "/work/app/a.py"];
    await sb.close(all);
    expect(await readOwn(".env")).toBe(SECRET);
    await sb.close([...all, "/work/later"]);
    await sb.close(["/work/later"]);
    expect(await modes()).toEqual(before);
  }, 60_000);

  it("sudo is the account's alone as long as something is closed, in a container made again too", async () => {
    const asked = async (user?: string) => (await sh("sudo -n true", user)).code === 0;
    await sb.close(["/work/app"]);
    expect([await asked(), await asked("10001:10004")]).toEqual([false, sudo]);
    await run("docker", ["rm", "-f", CONTAINER]);
    resetUserSandboxCache();
    sb = getUserSandbox(990_002, ACCOUNT, await racineTravail(ACCOUNT));
    expect(await readOwn("app/a.py")).toBe(SECRET);
    await sb.close(["/work/app"]);
    expect([await asked(), await asked("10001:10004")]).toEqual([false, sudo]);
    await sb.close([]);
    expect(await asked()).toBe(sudo);
  }, 60_000);
});
