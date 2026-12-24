// SPDX-License-Identifier: MIT
/** packages/sandbox/src/cli.ts — Docker client of the sandbox (`_DockerCLI`): bounded (124 on timeout), cancellable calls, and streamed `docker exec`. */
import { spawn } from "node:child_process";
import { constants } from "node:os";
import type { Readable, Writable } from "node:stream";

import { messageErreurOs } from "@elpis/common";

import { callDocker, dockerBinary } from "./docker";

export type DockerReply = [number, Buffer, Buffer];

export interface CallOptions {
  /** Timeout in seconds (30 by default, like `call(timeout=30)`). */
  readonly timeoutS?: number;
  readonly input?: Buffer;
  readonly signal?: AbortSignal;
}

/** Running `docker exec` process: `done` yields the return code (negative if killed by a signal). */
export interface DockerProcess {
  readonly stdin: Writable | null;
  readonly stdout: Readable;
  readonly stderr: Readable;
  readonly done: Promise<number>;
  kill(): void;
}

export interface DockerClient {
  readonly bin: string;
  call(args: readonly string[], options?: CallOptions): Promise<DockerReply>;
  start(args: readonly string[], options: { input: boolean }): DockerProcess;
}

/** Failure to spawn the binary (`FileNotFoundError`…): message of `str(OSError)`. */
export class LaunchError extends Error {
  readonly code: string;

  constructor(e: unknown, binary: string) {
    super(messageErreurOs(e, binary));
    this.name = "ErreurLancement";
    this.code = String((e as { code?: unknown }).code ?? "");
  }
}

function isSpawnError(e: unknown): boolean {
  return typeof (e as { syscall?: unknown } | null)?.syscall === "string";
}

/** Return code: exit code, or `-signal number`. */
export function returnCode(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  return signal ? -(constants.signals[signal] ?? 0) : -1;
}

export class DockerCli implements DockerClient {
  /** `shutil.which("docker") or "/usr/bin/docker"`, fixed at construction. */
  readonly bin: string;

  constructor(bin: string = dockerBinary()) {
    this.bin = bin;
  }

  /** `call`: (code, stdout, stderr); timeout → (124, "", "docker call timeout"), process killed. */
  async call(args: readonly string[], options: CallOptions = {}): Promise<DockerReply> {
    let r;
    try {
      r = await callDocker(args, (options.timeoutS ?? 30) * 1000, {
        binary: this.bin,
        ...(options.input ? { input: options.input } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (e) {
      if (isSpawnError(e)) throw new LaunchError(e, this.bin);
      throw e;
    }
    if (r.timedOut) return [124, Buffer.alloc(0), Buffer.from("docker call timeout")];
    return [returnCode(r.code, r.signal) || 0, r.output, r.error];
  }

  start(args: readonly string[], options: { input: boolean }): DockerProcess {
    const proc = spawn(this.bin, [...args], { stdio: [options.input ? "pipe" : "ignore", "pipe", "pipe"] });
    const done = new Promise<number>((ok, fail) => {
      proc.once("error", (e) => fail(isSpawnError(e) ? new LaunchError(e, this.bin) : e));
      proc.once("exit", (code, signal) => ok(returnCode(code, signal)));
    });
    proc.stdin?.on("error", () => undefined);
    return {
      stdin: proc.stdin,
      stdout: proc.stdout as Readable,
      stderr: proc.stderr as Readable,
      done,
      kill: () => {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
      },
    };
  }
}
