// SPDX-License-Identifier: MIT
/** packages/sandbox/src/docker.ts — local Docker CLI (looked up in PATH, calls bounded in time and in size, killed beyond) and container names/labels. */
import { spawn } from "node:child_process";

import { warnThrottled } from "@elpis/common";

import { which } from "./outils-hote";

export { decoderRemplace, which } from "./outils-hote";

export const CONTAINER_PREFIX = "elpis-sb-";
export const LABEL_NS = "elpis";
const DEFAULT_DOCKER = "/usr/bin/docker";
/** Longest reply to a call (bytes), its process killed beyond: what a sandbox runs decides what it prints. */
const LONGEST_REPLY = 8 * 2 ** 20;

export interface DockerResult {
  /** Exit code; `null` if the process was killed (timeout) or ended by a signal. */
  readonly code: number | null;
  /** Signal that ended the process, else `null`. */
  readonly signal: NodeJS.Signals | null;
  readonly output: Buffer;
  readonly error: Buffer;
  readonly timedOut: boolean;
}

/** `container_name(username)`: container name of an account (name already sanitized). */
export function containerName(username: string): string {
  return `${CONTAINER_PREFIX}${username}`;
}

/** `label(key, value)`: `elpis.<key>` or `elpis.<key>=<value>`. */
export function label(key: string, value: string | null = null): string {
  return value === null ? `${LABEL_NS}.${key}` : `${LABEL_NS}.${key}=${value}`;
}

/** `label_filter`: `--filter label=elpis.<key>[=<value>]` arguments of a `docker ps`. */
export function labelFilter(key: string, value: string | null = null): string[] {
  return ["--filter", `label=${label(key, value)}`];
}

/** `label_tpl`: Go template reading the label (`docker ps` if `ps`, else `docker inspect`). */
export function labelTpl(key: string, ps = false): string {
  return ps ? `{{.Label "${LABEL_NS}.${key}"}}` : `{{index .Config.Labels "${LABEL_NS}.${key}"}}`;
}

/** `shutil.which("docker") or "/usr/bin/docker"`, read again on each call. */
export function dockerBinary(): string {
  return which("docker") ?? DEFAULT_DOCKER;
}

export interface DockerCallOptions {
  /** Bytes written to standard input, then closed; without them, the input is closed at once. */
  readonly input?: Buffer;
  /** Cancellation: the process is killed, its end awaited, then the reason thrown. */
  readonly signal?: AbortSignal;
  readonly binary?: string;
}

/** Bounded `create_subprocess_exec` + `communicate()`: on timeout the process is killed (SIGKILL) and returned once it ends, without waiting for a descendant holding its pipes; a spawn error (ENOENT…) is thrown. */
export function callDocker(
  args: readonly string[],
  timeoutMs: number | null,
  options: DockerCallOptions = {},
): Promise<DockerResult> {
  const { input, signal } = options;
  if (signal?.aborted) return Promise.reject(signal.reason as Error);
  return new Promise((resolve, reject) => {
    const proc = spawn(options.binary ?? dockerBinary(), [...args], {
      stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let size = 0;
    const keep =
      (chunks: Buffer[]) =>
      (b: Buffer): void => {
        chunks.push(b);
        size += b.length;
        if (size <= LONGEST_REPLY || proc.killed) return;
        warnThrottled(`[sandbox] docker ${args[0]} killed`, new Error("reply too long"));
        proc.kill("SIGKILL");
      };
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    const abort = (): void => {
      clearTimeout(timer);
      proc.removeListener("close", settle);
      const raise = (): void => reject(signal?.reason as Error);
      if (proc.exitCode !== null || proc.signalCode !== null) return raise();
      proc.once("exit", raise);
      proc.kill("SIGKILL");
    };
    proc.stdout?.on("data", keep(stdoutChunks));
    proc.stderr?.on("data", keep(stderrChunks));
    proc.once("error", (e) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(e);
    });
    function settle(code: number | null): void {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve({
        code,
        signal: proc.signalCode,
        output: Buffer.concat(stdoutChunks),
        error: Buffer.concat(stderrChunks),
        timedOut: timedOut,
      });
    }
    proc.once("close", settle);
    signal?.addEventListener("abort", abort, { once: true });
    if (input && proc.stdin) {
      proc.stdin.on("error", () => undefined);
      proc.stdin.end(input);
    }
    if (timeoutMs !== null) {
      timer = setTimeout(() => {
        timedOut = true;
        proc.removeListener("close", settle);
        if (proc.exitCode !== null || proc.signalCode !== null) return settle(null);
        proc.once("exit", () => settle(null));
        proc.kill("SIGKILL");
      }, timeoutMs);
    }
  });
}
