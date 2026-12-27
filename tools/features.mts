// SPDX-License-Identifier: MIT
/** tools/features.mts — map of the three apps: their layers from bottom to top and the members of each (first-level folders and root files of `src`); read by the lint boundary rules, the scope check and the check of ARCHITECTURE.md. */

export type Layer = {
  name: string;
  /** First-level folders of `src`, or of one of its containers. */
  folders?: readonly string[];
  /** Files directly in `src`, or directly in one of its containers. */
  files?: readonly string[];
};
export type App = {
  /** Source folder, from the repository root. */
  src: string;
  /** Folders of `src` that only group members: `features/chat` and `components/chat` are both the member `chat`. */
  containers?: readonly string[];
  /** Bottom to top: a member imports its own layer and the ones below, never one above. */
  layers: readonly Layer[];
};

export const APPS: Readonly<Record<string, App>> = {
  core: {
    src: "apps/core/src",
    layers: [
      {
        name: "platform",
        folders: ["audit-log", "events", "web"],
        files: [
          "app.ts",
          "base.ts",
          "core-module.ts",
          "cycle.ts",
          "ecoute.ts",
          "journal.ts",
          "language.ts",
          "mode.ts",
          "routes.ts",
          "securite.ts",
          "version.ts",
        ],
      },
      {
        name: "services",
        folders: ["accounts", "git", "identity", "llm", "notifications", "observability", "relay", "secrets"],
      },
      { name: "engine", folders: ["chat", "context", "loop", "prompts", "tools", "turn"] },
      {
        name: "features",
        folders: [
          "appearance",
          "charts",
          "desktop",
          "executions",
          "images",
          "jobs",
          "memory",
          "projects",
          "routines",
          "skills",
          "voice",
          "web-preview",
        ],
        files: ["bureau.ts"],
      },
      { name: "console", folders: ["admin", "cli", "ops"] },
      {
        name: "assembly",
        files: [
          "chat-engine.ts",
          "composition.ts",
          "exploitation.ts",
          "familles.ts",
          "index.ts",
          "main.ts",
          "modules.ts",
        ],
      },
    ],
  },
  toolhost: {
    src: "apps/toolhost/src",
    layers: [
      {
        name: "platform",
        files: [
          "app.ts",
          "base-hote.ts",
          "base.ts",
          "best-effort.ts",
          "callback-schema.ts",
          "callback.ts",
          "config.ts",
          "cycle.ts",
          "decrire.ts",
          "journal.ts",
          "manifest.ts",
          "porte.ts",
          "redacted-cause.ts",
          "tool-refusal.ts",
          "toolhost-config-schema.ts",
          "utf8-json.ts",
        ],
      },
      { name: "services", folders: ["files", "sandbox"], files: ["reponse-agent.ts"] },
      { name: "engine", folders: ["mcp"] },
      {
        name: "features",
        folders: ["git", "office", "terminal"],
        files: [
          "apercu-fichiers.ts",
          "apercu-reecriture.ts",
          "captures.ts",
          "import-ax.ts",
          "preview-tunnel.ts",
          "trames.ts",
        ],
      },
      {
        name: "assembly",
        files: ["composition.ts", "index.ts", "lanceur.ts", "main.ts", "self-check.ts", "stdio.ts"],
      },
    ],
  },
  web: {
    src: "apps/frontend/src",
    containers: ["components", "features"],
    layers: [
      { name: "platform", folders: ["platform", "styles", "types", "utils"] },
      { name: "shared", folders: ["auth", "common"] },
      {
        name: "features",
        folders: [
          "admin",
          "agents",
          "chat",
          "desktop",
          "editor",
          "images",
          "mascot",
          "projects",
          "routines",
          "secrets",
          "settings",
          "skills",
          "studio",
          "templates",
          "terminal",
          "voice",
        ],
      },
      { name: "shell", folders: ["app", "entries", "root"], files: ["A11yAnnouncer.vue"] },
    ],
  },
};

export type Place = {
  app: string;
  /** Folder name, or root file name without its extension. */
  member: string;
  /** Rank of the member's layer, 0 at the bottom; -1 when the map does not list the member. */
  layer: number;
  layerName: string;
  /** Folder of the member from the repository root; `null` for a root file. */
  folder: string | null;
};

const stem = (name: string): string => name.replace(/\.[a-z]+$/, "");

/** Place of a repository path (a file, or an import target with or without its extension); `null` outside the source of every app. */
export function placeOf(path: string): Place | null {
  for (const [app, { src, containers = [], layers }] of Object.entries(APPS)) {
    if (!path.startsWith(`${src}/`)) continue;
    const parts = path.slice(src.length + 1).split("/");
    const container = parts.length > 1 && containers.includes(parts[0]!) ? `/${parts.shift()!}` : "";
    const name = parts[0]!;
    for (const [layer, l] of layers.entries()) {
      if (l.folders?.includes(name))
        return { app, member: name, layer, layerName: l.name, folder: `${src}${container}/${name}` };
      const file = parts.length === 1 ? l.files?.find((f) => f === name || stem(f) === name) : undefined;
      if (file !== undefined) return { app, member: stem(file), layer, layerName: l.name, folder: null };
    }
    return { app, member: name, layer: -1, layerName: "", folder: null };
  }
  return null;
}

export type Refusal = { kind: "direction" | "door"; from: Place; to: Place };

/** Why the file `from` may not import `target` (repository paths): `direction` when the target sits in a higher layer, `door` when it is a file inside another member that has an `index.ts` (`hasDoor`). */
export function refusals(from: string, target: string, hasDoor: (folder: string) => boolean): Refusal[] {
  const [a, b] = [placeOf(from), placeOf(target)];
  if (a === null || b === null || a.app !== b.app || a.layer < 0 || b.layer < 0 || a.member === b.member)
    return [];
  const out: Refusal[] = [];
  if (b.layer > a.layer) out.push({ kind: "direction", from: a, to: b });
  const inside = b.folder !== null && !/^(\/index(\.[a-z]+)?)?$/.test(target.slice(b.folder.length));
  if (inside && hasDoor(b.folder!)) out.push({ kind: "door", from: a, to: b });
  return out;
}
