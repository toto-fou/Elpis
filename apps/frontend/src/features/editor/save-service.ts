// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/save-service.ts — editor saves: per-pane delay tied to the source file, one write in flight per file, never overwritten by an older version. */
import { log } from "../../platform/log";

export interface SaveSnapshot {
  readonly text: string;
  readonly version: number;
}

/** `silent`: automatic save (an already written version is skipped); `force`: without the disk precondition. */
export interface SaveServiceOptions {
  readonly silent: boolean;
  readonly force: boolean;
  readonly source?: string | undefined;
}

export interface SaveServiceDeps {
  read(path: string): SaveSnapshot | null;
  write(path: string, text: string, options: SaveServiceOptions): Promise<boolean>;
  saved(path: string, version: number): void;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (token: unknown) => void;
  /** Due time of a delay: by default `save(path)`; the editor runs its guards again here (modified tab, read-only). */
  due?: (path: string) => Promise<unknown>;
  /** Called once per streak of failed due saves (the tab stays modified, nothing is lost). */
  onFailure?: (path: string) => void;
}

const AUTO: SaveServiceOptions = { silent: true, force: false };

export type SaveOutcome = "saved" | "up-to-date" | "absent" | "failed";

interface Delay {
  readonly path: string;
  readonly token: unknown;
}

export class SaveService {
  private readonly inFlight = new Map<string, Promise<SaveOutcome>>();
  private readonly queued = new Map<string, { promise: Promise<SaveOutcome>; options: SaveServiceOptions }>();
  private readonly writtenVersion = new Map<string, number>();
  private readonly delays = new Map<string, Delay>();

  private readonly deps: SaveServiceDeps;
  /** One report per streak of failed scheduled saves. */
  private failureReported = false;

  constructor(deps: SaveServiceDeps) {
    this.deps = deps;
  }

  /** Schedules (or reschedules) the delayed save of a pane; the path is fixed at the call. */
  schedule(pane: string, path: string, delayMs: number): void {
    this.cancelDelay(pane);
    if (delayMs <= 0) return;
    const plan = this.deps.schedule ?? ((r: () => void, d: number) => setTimeout(r, d));
    const token = plan(() => {
      this.delays.delete(pane);
      void this.due(path);
    }, delayMs);
    this.delays.set(pane, { path, token });
  }

  /** Fires the delayed save of a pane at once (tab change); nothing if none waits. */
  flush(pane: string): Promise<unknown> | null {
    const delay = this.delays.get(pane);
    if (!delay) return null;
    this.cancelDelay(pane);
    return this.due(delay.path);
  }

  private due(path: string): Promise<unknown> {
    if (!this.deps.due) return this.save(path);
    return this.deps.due(path).then(
      () => {
        this.failureReported = false;
      },
      (err: unknown) => {
        log.warn("[editor] scheduled save failed:", err instanceof Error ? err.name : "error");
        if (this.failureReported) return;
        this.failureReported = true;
        this.deps.onFailure?.(path);
      },
    );
  }

  inProgress(path: string): boolean {
    return this.inFlight.has(path);
  }

  inFlightFor(path: string): Promise<SaveOutcome> | null {
    return this.inFlight.get(path) ?? null;
  }

  cancelDelay(pane: string): void {
    const delay = this.delays.get(pane);
    if (!delay) return;
    this.delays.delete(pane);
    (this.deps.cancel ?? ((j: unknown) => clearTimeout(j as ReturnType<typeof setTimeout>)))(delay.token);
  }

  /** Cancels all delays (editor release, logout). */
  cancelDelays(): void {
    for (const pane of [...this.delays.keys()]) this.cancelDelay(pane);
  }

  delayedPath(pane: string): string | null {
    return this.delays.get(pane)?.path ?? null;
  }

  /** One write in flight per file; further requests merge into one resume that reads the latest content. */
  save(path: string, options: SaveServiceOptions = AUTO): Promise<SaveOutcome> {
    const flight = this.inFlight.get(path);
    if (!flight) return this.start(path, options);
    const file = this.queued.get(path);
    if (file) {
      file.options = {
        ...file.options,
        silent: file.options.silent && options.silent,
        force: file.options.force || options.force,
      };
      return file.promise;
    }
    const entry = { options, promise: Promise.resolve<SaveOutcome>("absent") };
    entry.promise = flight.then(
      () => this.resume(path),
      () => this.resume(path),
    );
    this.queued.set(path, entry);
    return entry.promise;
  }

  private resume(path: string): Promise<SaveOutcome> {
    const options = this.queued.get(path)?.options ?? AUTO;
    this.queued.delete(path);
    return this.start(path, options);
  }

  private start(path: string, options: SaveServiceOptions): Promise<SaveOutcome> {
    const snapshot = this.deps.read(path);
    if (!snapshot) return Promise.resolve("absent");
    const written = this.writtenVersion.get(path);
    if (options.silent && !options.force && written !== undefined && snapshot.version <= written)
      return Promise.resolve("up-to-date");
    const flight = this.write(path, snapshot, options).finally(() => {
      if (this.inFlight.get(path) === flight) this.inFlight.delete(path);
    });
    this.inFlight.set(path, flight);
    return flight;
  }

  private async write(
    path: string,
    snapshot: SaveSnapshot,
    options: SaveServiceOptions,
  ): Promise<SaveOutcome> {
    let ok: boolean;
    try {
      ok = await this.deps.write(path, snapshot.text, options);
    } catch {
      ok = false;
    }
    if (!ok) return "failed";
    const written = this.writtenVersion.get(path);
    if (written === undefined || snapshot.version > written) this.writtenVersion.set(path, snapshot.version);
    this.deps.saved(path, snapshot.version);
    return "saved";
  }

  /** Forgets the state of a closed, renamed or reloaded file. */
  forget(path: string): void {
    this.writtenVersion.delete(path);
    for (const [pane, delay] of this.delays) if (delay.path === path) this.cancelDelay(pane);
  }
}
