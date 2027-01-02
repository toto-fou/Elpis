// SPDX-License-Identifier: MIT
/** vitest.global-setup.mts — one temporary folder per run (`VITEST_ELPIS_TMP`), removed at the end even when a test file stops before its cleanup, and an environment where no test reaches the real services of the machine. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** Tests that run on real containers, each opted in by its own variable set to 1. */
const REAL_DOCKER = [
  "ELPIS_INTEROP_DOCKER",
  "ELPIS_TEST_SANDBOX_BROWSER",
  "ELPIS_TEST_SANDBOX_CLOSED",
  "ELPIS_TEST_SANDBOX_NETWORK",
];

export default function globalSetup(): () => void {
  const folder = mkdtempSync(path.join(tmpdir(), "elpis-vitest-tmp-"));
  process.env["VITEST_ELPIS_TMP"] = folder;
  // Tests that need the MCP warm-up or the cleanup of the subagents' browsers at start ask for it.
  process.env["MCP_PREWARM"] = "0";
  process.env["BROWSER_CHILD_CLEANUP"] = "0";
  // Security log of the tests in the temporary folder: never the host's, nor its signing key.
  process.env["ELPIS_AUDIT_DIR"] = path.join(folder, "audit");
  process.env["ELPIS_AUDIT_KEY_PATH"] = path.join(folder, "audit.key.missing");
  // Unreachable by default: a real local instance is never called.
  process.env["MAIN_INTERNAL_URL"] = "http://127.0.0.1:9";
  process.env["MAIN_PUBLIC_URL"] = "http://127.0.0.1:9";
  // No test reaches the host's Docker daemon (a fake docker first in PATH is not concerned); real-Docker tests opt in.
  if (!REAL_DOCKER.some((name) => process.env[name] === "1"))
    process.env["DOCKER_HOST"] = `unix://${path.join(folder, "no-docker.sock")}`;
  return () => {
    rmSync(folder, { recursive: true, force: true });
  };
}
