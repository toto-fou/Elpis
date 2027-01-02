// SPDX-License-Identifier: MIT
/** tools/features.mts — map of the three apps: their layers from bottom to top and the members of each (first-level folders and root files of `src`); read by the lint boundary rules, the scope check and the test of ARCHITECTURE.md. */

export type Layer = {
  name: string;
  /** First-level folders (`turn`) and root files (`base.ts`) of `src`, or of one of its containers. */
  members: readonly string[];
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
        members: [
          "audit-log",
          "events",
          "web",
          "app.ts",
          "base.ts",
          "core-module.ts",
          "cycle.ts",
          "ecoute.ts",
          "journal.ts",
          "language.ts",
          "mode.ts",
          "routes.ts",
          "runtime-files.ts",
          "securite.ts",
          "version.ts",
        ],
      },
      {
        name: "services",
        members: [
          "accounts",
          "git",
          "identity",
          "llm",
          "notifications",
          "observability",
          "relay",
          "sandbox",
          "secrets",
        ],
      },
      { name: "engine", members: ["chat", "context", "loop", "prompts", "tools", "turn"] },
      {
        name: "features",
        members: [
          "appearance",
          "charts",
          "desktop",
          "executions",
          "images",
          "jobs",
          "memory",
          "projects",
          "routines",
          "settings",
          "skills",
          "voice",
          "web-preview",
          "bureau.ts",
        ],
      },
      { name: "console", members: ["admin", "cli", "ops"] },
      {
        name: "assembly",
        members: [
          "chat-engine.ts",
          "composition.ts",
          "exploitation.ts",
          "familles.ts",
          "index.ts",
          "main.ts",
          "modules-admin.ts",
          "modules-main.ts",
        ],
      },
    ],
  },
  toolhost: {
    src: "apps/toolhost/src",
    layers: [
      {
        name: "platform",
        members: [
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
          "routes.ts",
          "tool-refusal.ts",
          "toolhost-config-schema.ts",
          "utf8-json.ts",
        ],
      },
      { name: "services", members: ["files", "sandbox", "reponse-agent.ts"] },
      { name: "engine", members: ["mcp"] },
      {
        name: "features",
        members: [
          "git",
          "office",
          "terminal",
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
        members: ["composition.ts", "index.ts", "lanceur.ts", "main.ts", "self-check.ts", "stdio.ts"],
      },
    ],
  },
  web: {
    src: "apps/frontend/src",
    containers: ["components", "features"],
    layers: [
      { name: "platform", members: ["platform", "styles", "types", "utils"] },
      { name: "shared", members: ["auth", "common"] },
      {
        name: "features",
        members: [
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
          "web-preview",
        ],
      },
      { name: "shell", members: ["app", "entries", "root", "A11yAnnouncer.vue"] },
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

/** Place of a repository path (a file, or an import target with or without its extension; `src` itself is its `index`); `null` outside the source of every app. */
export function placeOf(path: string): Place | null {
  for (const [app, { src, containers = [], layers }] of Object.entries(APPS)) {
    if (path !== src && !path.startsWith(`${src}/`)) continue;
    const parts = path === src ? ["index"] : path.slice(src.length + 1).split("/");
    const container = parts.length > 1 && containers.includes(parts[0]!) ? `/${parts.shift()!}` : "";
    const name = parts[0]!;
    for (const [layer, { name: layerName, members }] of layers.entries()) {
      const found = members.find((m) => m === name || (parts.length === 1 && stem(m) === stem(name)));
      if (found === undefined) continue;
      const folder = found.includes(".") ? null : `${src}${container}/${name}`;
      return { app, member: stem(found), layer, layerName, folder };
    }
    return { app, member: name, layer: -1, layerName: "", folder: null };
  }
  return null;
}

/** Member that a file of `from` may not import as `target` (repository path), else `null`: `direction` when it sits in a higher layer, `door` when `target` is a file inside a member that has an `index.ts` (`hasDoor`). */
export function refusedBy(
  kind: "direction" | "door",
  from: Place,
  target: string,
  hasDoor: (folder: string) => boolean,
): Place | null {
  const to = placeOf(target);
  if (to === null || to.app !== from.app || to.layer < 0 || to.member === from.member) return null;
  const { folder } = to;
  const refused =
    kind === "direction"
      ? to.layer > from.layer
      : folder !== null &&
        ![folder, `${folder}/index`, `${folder}/index.ts`].includes(target) &&
        hasDoor(folder);
  return refused ? to : null;
}
