// SPDX-License-Identifier: MIT
/** packages/sandbox/src/image-loader.ts — loading of the sandbox image from its offline archive (executors/_image_loader.py): process state, background `docker load`, bounded wait. */
import { statSync } from "node:fs";

import { fixedText, journalDe, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { callDocker, decoderRemplace } from "./docker";
import { candidateTarPaths, findImageArchive } from "./image";

export type ImageLoadStatus = "not_checked" | "loaded" | "loading" | "not_found" | "error";

export interface ImageLoadState {
  readonly status: ImageLoadStatus;
  readonly started_at: number | null;
  readonly finished_at: number | null;
  readonly error: string | null;
  readonly archive_path: string | null;
  readonly image: string | null;
  readonly progress_msg: string;
}

/** Delays (ms), adjustable by tests. */
export const loadSettings = {
  inspectMs: 10_000,
  loadMs: 300_000,
  waitMs: 330_000,
  staleS: 400,
};

function emptyState(): ImageLoadState {
  return {
    status: "not_checked",
    started_at: null,
    finished_at: null,
    error: null,
    archive_path: null,
    image: null,
    progress_msg: "",
  };
}

function loadState(fields: Partial<ImageLoadState>): ImageLoadState {
  return { ...emptyState(), ...fields };
}

const now = (): number => Date.now() / 1000;

let current: ImageLoadState = emptyState();
let pending: Promise<void> | null = null;
let lockQueue: Promise<unknown> = Promise.resolve();

/** `ImageLoadState.to_dict()`: durations rounded like `round(x, 1)`, as plain numbers. */
export function imageStateDict(s: ImageLoadState): Dict {
  const d: Dict = {
    status: s.status,
    image: s.image,
    archive_path: s.archive_path,
    progress_msg: s.progress_msg,
  };
  if (s.error) d["error"] = s.error;
  if (s.started_at && s.status === "loading") d["elapsed_s"] = Number(fixedText(now() - s.started_at, 1));
  if (s.started_at && s.finished_at) d["duration_s"] = Number(fixedText(s.finished_at - s.started_at, 1));
  return d;
}

export function getImageLoadState(): ImageLoadState {
  return current;
}

/** `reset_state`: checked again on the next call. */
export function resetImageLoadState(): void {
  current = emptyState();
}

/** `_is_image_loaded`: `docker image inspect` (10 s; timeout = absent). */
async function isImageLoaded(image: string): Promise<boolean> {
  const r = await callDocker(["image", "inspect", image], loadSettings.inspectMs);
  return !r.timedOut && r.code === 0;
}

/** `_docker_load`: `docker load -i <archive>` (5 min), then the image must be listed. */
async function dockerLoad(archive: string, image: string): Promise<[boolean, string]> {
  journalDe("sandbox").info(`[image-loader] docker load -i ${archive} ...`);
  const r = await callDocker(["load", "-i", archive], loadSettings.loadMs);
  if (r.timedOut) return [false, `Timeout (>5min) sur docker load ${archive}`];
  if (r.code !== 0)
    return [false, `docker load échec : ${safeSlice(decoderRemplace(r.error).trim(), 0, 500)}`];
  if (!(await isImageLoaded(image)))
    return [
      false,
      `docker load OK mais l'image '${image}' n'est pas listée. L'archive contient-elle bien cette image ?`,
    ];
  return [true, safeSlice(decoderRemplace(r.output).trim(), 0, 300)];
}

async function loadInBackground(archive: string, image: string): Promise<void> {
  const startedAt = current.started_at;
  let ok: boolean;
  let message: string;
  try {
    [ok, message] = await dockerLoad(archive, image);
  } catch (e) {
    [ok, message] = [false, `Exception pendant docker load : ${String(e)}`];
    journalDe("sandbox").error(`[image-loader] docker load a levé : ${String(e)}`);
  }
  current = loadState({
    status: ok ? "loaded" : "error",
    image,
    archive_path: archive,
    started_at: startedAt,
    finished_at: now(),
    error: ok ? null : message,
    progress_msg: ok ? "Image chargée" : "Échec du chargement",
  });
  if (ok) journalDe("sandbox").info(`[image-loader] ✓ ${image} chargée`);
  else journalDe("sandbox").error(`[image-loader] ✗ ${image} : ${message}`);
}

/** Process-wide exclusion queue. */
async function underLock<T>(f: () => Promise<T>): Promise<T> {
  const previous = lockQueue;
  let release = (): void => undefined;
  lockQueue = new Promise<void>((ok) => {
    release = ok;
  });
  await previous;
  try {
    return await f();
  } finally {
    release();
  }
}

async function awaitPending(signal?: AbortSignal): Promise<void> {
  if (pending === null) return;
  let timer: NodeJS.Timeout | undefined;
  let abort: (() => void) | undefined;
  try {
    await Promise.race([
      pending,
      new Promise<void>((ok, fail) => {
        timer = setTimeout(ok, loadSettings.waitMs);
        if (!signal) return;
        abort = () => fail(signal.reason as Error);
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

/** `ensure_image_loaded`: image present, else background `docker load` of its archive (`blocking`: waited for 330 s at most). */
export async function ensureImageLoaded(
  image: string,
  options: { blocking?: boolean; signal?: AbortSignal } = {},
): Promise<ImageLoadState> {
  const blocking = options.blocking ?? false;
  if (current.status === "loaded" && current.image === image) return current;
  if (current.status === "loading" && current.image === image) {
    if (current.started_at && now() - current.started_at > loadSettings.staleS) {
      journalDe("sandbox").error(
        `[image-loader] LOADING périmé (${Math.round(now() - current.started_at)}s) pour ${image} — requalifié en ERROR, nouvel essai`,
      );
      current = loadState({
        status: "error",
        image,
        error: "Chargement interrompu (tâche morte) — nouvel essai en cours.",
        progress_msg: "Échec",
      });
    } else {
      if (blocking) await awaitPending(options.signal);
      return current;
    }
  }
  const launched = await underLock(async () => {
    if (current.status === "loaded" && current.image === image) return false;
    if (current.status === "loading" && current.image === image) return false;
    if (await isImageLoaded(image)) {
      current = loadState({ status: "loaded", image, progress_msg: "Image déjà présente" });
      return false;
    }
    const archive = findImageArchive(image);
    if (archive === null) {
      current = loadState({
        status: "not_found",
        image,
        error:
          "Archive de l'image introuvable. Cherché dans :\n" +
          candidateTarPaths(image)
            .map((p) => `  • ${p}`)
            .join("\n") +
          "\n\nBuild l'image avec deploy/docker/sandbox/build_offline.sh " +
          "et place le .tar.gz à l'un de ces emplacements.",
        progress_msg: "Archive introuvable",
      });
      return false;
    }
    current = loadState({
      status: "loading",
      image,
      archive_path: archive,
      started_at: now(),
      progress_msg: `Chargement de l'image (${Math.floor(statSync(archive).size / (1024 * 1024))} MB)…`,
    });
    pending = loadInBackground(archive, image);
    return true;
  });
  if (launched && blocking) await awaitPending(options.signal);
  return current;
}
