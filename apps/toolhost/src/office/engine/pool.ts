// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/engine/pool.ts — the threads of the Office engine: a call has one for itself, kept warm for the next, ended when the call is given up, lasts too long or needs too much memory. */
import { existsSync } from "node:fs";
import { availableParallelism, totalmem } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

import { racineDepot } from "@elpis/config";
import { OfficeError } from "@elpis/office";
import type { Context, Notes } from "@elpis/office";

import type { EngineCall, Made } from "./calls";
import { fromFault, toFault } from "./messages";
import type { FromThread, ThreadData, ToThread } from "./messages";

const THREADS_MOST = Math.min(4, Math.max(1, availableParallelism() - 1));
/** Time a call may take, shorter than what the model waits for a tool: it is told why. */
const CALL_MS = 120_000;
/** Time a thread waits for another call before it gives its memory back. */
const IDLE_MS = 600_000;
/** Threads the calls of one account hold at the same time: the other accounts find one. */
const SHARE = Math.ceil(THREADS_MOST / 2);
/** What this host may use: the limit of its service, else the memory of the machine. */
const MEMORY = Math.min(totalmem(), process.constrainedMemory() || Infinity);
/** Memory for the objects of a call: all the threads together leave half of it to the rest. */
const HEAP_MB = Math.min(1536, Math.floor(MEMORY / 2 ** 20 / (2 * THREADS_MOST)));

/** What a call may ask of the workspace of its account. */
export type Workspace = Pick<Context, "file" | "picture">;
const nothing = (): Promise<never> => Promise.reject(new Error("this call reads no other file"));
/** The workspace of a call that has all it needs. */
export const NOWHERE: Workspace = { file: nothing, picture: nothing };

/** What goes with a call: whose it is, where its files are, what to tell with its result, when it is given up. */
export interface Terms {
  readonly account: string;
  readonly workspace: Workspace;
  readonly notes: Notes;
  readonly signal: AbortSignal;
  /** Time the call may take once it has its thread, in ms. */
  readonly longest?: number;
}

interface Job extends Pick<Terms, "workspace" | "notes"> {
  readonly resolve: (made: Made) => void;
  readonly reject: (reason: unknown) => void;
}

/** A call that waits for a thread. */
interface Waiting extends PromiseWithResolvers<EngineThread> {
  readonly account: string;
}

/** The entry of a thread: beside the bundle of the host, else among the sources. */
function entry(): URL {
  const found = ["./office-thread.mjs", "./thread.ts"]
    .map((name) => new URL(name, import.meta.url))
    .find((url) => existsSync(fileURLToPath(url)));
  if (found === undefined) throw new Error("the Office engine is not installed beside the tool host");
  return found;
}

const tooBig = (): OfficeError =>
  new OfficeError("this needs more memory than one call may use: nothing was written", {
    code: "too_large",
    fix: "work on less at a time: fewer rows, or the content split between several files",
  });
const tooLong = (longest: number): OfficeError =>
  new OfficeError(`still not done after ${longest / 1000} s: nothing was written`, {
    code: "timeout",
    fix: "work on less at a time; a regular expression with nested repetitions is often the reason",
  });

class EngineThread {
  private readonly worker: Worker;
  private job: Job | null = null;
  /** Whose call has it. */
  account: string | null = null;
  /** Ended, or about to be: it takes no other call. */
  isSpent = false;

  constructor(plotter: string) {
    const file = entry();
    this.worker = new Worker(file, {
      workerData: { elpis: "office", plotter } satisfies ThreadData,
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
      ...(file.pathname.endsWith(".ts") ? { execArgv: ["--import", "tsx"] } : {}),
    });
    this.worker.unref();
    this.worker.on("message", (message: FromThread) => void this.receive(message));
    this.worker.on("error", (error: Error & { code?: string }) =>
      this.end(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? tooBig() : error),
    );
    this.worker.on("exit", (code) => this.end(new Error(`the Office engine stopped (code ${code})`)));
  }

  run(call: EngineCall, { workspace, notes }: Terms): Promise<Made> {
    return new Promise((resolve, reject) => {
      this.job = { workspace, notes, resolve, reject };
      this.worker.ref();
      this.say({ type: "call", call });
    });
  }

  /** Ends the thread and what it was doing. */
  end(reason: unknown): void {
    this.isSpent = true;
    this.settle((job) => job.reject(reason));
    void this.worker.terminate();
  }

  private say(message: ToThread): void {
    this.worker.postMessage(message);
  }

  private settle(finish: (job: Job) => void): void {
    const { job } = this;
    this.job = null;
    this.worker.unref();
    if (job) finish(job);
  }

  private async receive(message: FromThread): Promise<void> {
    const { job } = this;
    if (job === null) return;
    if (message.type === "ask") {
      const { id, what, path: name } = message;
      try {
        this.say({ type: "given", id, value: await job.workspace[what](name) });
      } catch (error) {
        this.say({ type: "refused", id, fault: toFault(error) });
      }
      return;
    }
    for (const fix of message.fixes) job.notes.fix(fix);
    for (const warning of message.warnings) job.notes.warn(warning);
    if (message.type === "failed") this.settle(({ reject }) => reject(fromFault(message.fault)));
    else {
      this.isSpent ||= message.isHeavy;
      this.settle(({ resolve }) => resolve(message.made));
    }
  }
}

export class EnginePool {
  private readonly plotter: string;
  private readonly threads = new Set<EngineThread>();
  private readonly waiting = new Set<Waiting>();
  /** The one kept for the next call, and the end it will have if none comes. */
  private spare: { thread: EngineThread; end: NodeJS.Timeout } | null = null;

  /** `plotter`: the library of the chat that draws charts, as the interface builds it. */
  constructor(plotter = path.join(racineDepot(), "apps", "frontend", "dist", "echarts-ssr.cjs")) {
    this.plotter = plotter;
  }

  /** Does a call in a thread of its own; rejects with an `OfficeError` written for the model, or with the reason of the signal. */
  async run(call: EngineCall, terms: Terms): Promise<Made> {
    const { account, signal, longest = CALL_MS } = terms;
    signal.throwIfAborted();
    const thread = await this.take(account, signal);
    const over = AbortSignal.any([signal, AbortSignal.timeout(longest)]);
    const stop = (): void => thread.end(signal.aborted ? signal.reason : tooLong(longest));
    over.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      return await thread.run(call, terms);
    } finally {
      over.removeEventListener("abort", stop);
      this.giveBack(thread);
    }
  }

  /** Has a thread ready for the call that comes, started while its file is being read. */
  warm(): void {
    if (this.spare === null && this.threads.size < THREADS_MOST) this.keep(this.start());
  }

  /** The host stops: the calls in progress and those that wait fail. */
  close(): void {
    const reason = new Error("the tool host is stopping");
    for (const { reject } of this.waiting) reject(reason);
    this.waiting.clear();
    for (const thread of this.threads) this.drop(thread, reason);
    clearTimeout(this.spare?.end);
    this.spare = null;
  }

  private start(): EngineThread {
    const thread = new EngineThread(this.plotter);
    this.threads.add(thread);
    return thread;
  }

  private keep(thread: EngineThread): void {
    const end = setTimeout(() => {
      this.spare = null;
      this.drop(thread);
    }, IDLE_MS);
    this.spare = { thread, end: end.unref() };
  }

  private drop(thread: EngineThread, reason = new Error("this thread has no more to do")): void {
    this.threads.delete(thread);
    thread.end(reason);
  }

  /** A thread for a call, when its turn comes. */
  private take(account: string, signal: AbortSignal): Promise<EngineThread> {
    const waiting: Waiting = { account, ...Promise.withResolvers<EngineThread>() };
    const stop = (): void => {
      this.waiting.delete(waiting);
      waiting.reject(signal.reason);
    };
    this.waiting.add(waiting);
    signal.addEventListener("abort", stop, { once: true });
    this.serve();
    return waiting.promise.finally(() => signal.removeEventListener("abort", stop));
  }

  /** Gives the free threads to the calls that wait: the first come, within the share of its account. */
  private serve(): void {
    for (const waiting of this.waiting) {
      const held = [...this.threads].filter(({ account }) => account === waiting.account).length;
      if (held >= SHARE || (this.spare === null && this.threads.size >= THREADS_MOST)) continue;
      this.waiting.delete(waiting);
      try {
        const thread = this.ready();
        thread.account = waiting.account;
        waiting.resolve(thread);
      } catch (error) {
        waiting.reject(error);
      }
    }
  }

  /** The thread kept for the next call, or a new one. */
  private ready(): EngineThread {
    const { spare } = this;
    this.spare = null;
    clearTimeout(spare?.end);
    if (spare && !spare.thread.isSpent) return spare.thread;
    if (spare) this.drop(spare.thread);
    return this.start();
  }

  private giveBack(thread: EngineThread): void {
    thread.account = null;
    if (thread.isSpent || this.spare) this.drop(thread);
    else this.keep(thread);
    this.serve();
  }
}

/** The threads of this host, shared by the tools and the previews. */
export const engine = new EnginePool();
