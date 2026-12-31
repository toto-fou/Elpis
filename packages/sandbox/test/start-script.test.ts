// SPDX-License-Identifier: MIT
/** packages/sandbox/test/start-script.test.ts — services/sandbox-agent/start.sh started as `container.ts` starts it, a fake `setpriv` first in its PATH: nothing of the environment of the image reaches the root step, and the command goes on without root, word for word. */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

import { agentDir } from "../src/montages";
import { dossierTemporaire } from "./aides";

it("start.sh: clean environment, identity of the account, command kept as given", () => {
  const [tmp, clean] = dossierTemporaire("elpis-start-");
  try {
    const seen = path.join(tmp, "seen");
    writeFileSync(path.join(tmp, "setpriv"), `#!/bin/sh\n{ printf '%s\\0' "$@"; env; } > "${seen}"\n`, {
      mode: 0o755,
    });
    const words = ["-i", `PATH=${tmp}:/usr/bin:/bin`, "/bin/sh", path.join(agentDir(), "start.sh")];
    const { status, stderr } = spawnSync("/usr/bin/env", [...words, "sleep", "two  words", ""], {
      env: { PATH: "/usr/bin:/bin", LD_LIBRARY_PATH: "/elsewhere", ENV: "/elsewhere/env", OTHER: "1" },
      encoding: "utf8",
    });
    expect([status, stderr]).toEqual([0, ""]);
    const args = readFileSync(seen, "utf8").split("\0");
    const variables = (args.pop() ?? "").split("\n").map((l) => l.split("=")[0]);
    expect(variables.filter((v) => !["", "PATH", "PWD", "SHLVL", "_"].includes(v ?? ""))).toEqual([]);
    expect(args.slice(0, 6)).toEqual([
      "--reuid=10001",
      "--regid=10001",
      "--clear-groups",
      "--",
      "/bin/sh",
      "-c",
    ]);
    expect(args.slice(-4)).toEqual(["start", "sleep", "two  words", ""]);
  } finally {
    clean();
  }
});
