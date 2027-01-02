// SPDX-License-Identifier: MIT
/** apps/core/src/projects/routes.ts — `/api/projects*` and the project of a chat. */
import { HttpError } from "@elpis/common";
import { chatProjectSchema, projectCreateSchema, projectUpdateSchema } from "@elpis/contracts";
import { ErreurIntegrite } from "@elpis/db";
import type { Base } from "@elpis/db";
import { parseBody, parseParams, textParam } from "@elpis/http";
import { SandboxPathError, lexicalRel } from "@elpis/security";
import type { FastifyRequest } from "fastify";

import { requestAccountId } from "../accounts/routes";
import type { CoreModule } from "../core-module";
import { eraseProjectMemory } from "../memory/routes";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  projectsAvailable,
  sentProject,
  setChatProject,
  updateProject,
} from "./store";

function projectIdOf(req: FastifyRequest): string {
  return parseParams(req, { path: { project_id: textParam() } }).path.project_id;
}

/** Folder kept relative to the sandbox root, as its file routes read it. */
function sandboxFolder(typed: string): string {
  try {
    return lexicalRel("/work", typed, { tilde: false, allowRoot: false });
  } catch (e) {
    if (e instanceof SandboxPathError) throw new HttpError(422, "project_folder_outside");
    throw e;
  }
}

/** The only integrity rule of the table is the unique name. */
async function named<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (e) {
    if (e instanceof ErreurIntegrite) throw new HttpError(409, "project_name_taken");
    throw e;
  }
}

function requireProjects(): void {
  if (!projectsAvailable()) throw new HttpError(403, "projects_unavailable");
}

const mainSession = routesOf(["main"], "session");

export function projectRoutes(base: Base): Famille {
  return {
    nom: "projects",
    routes: [
      mainSession("GET", "/api/projects", async (req, rep) => {
        rep.header("cache-control", "no-cache");
        return { items: (await listProjects(base, requestAccountId(req))).map(sentProject) };
      }),
      mainSession("POST", "/api/projects", async (req) => {
        requireProjects();
        const uid = requestAccountId(req);
        const project = await named(createProject(base, uid, parseBody(req, projectCreateSchema).name));
        await eraseProjectMemory(base, uid, project.key);
        return sentProject(project);
      }),
      mainSession("PATCH", "/api/projects/:project_id", async (req) => {
        requireProjects();
        const uid = requestAccountId(req);
        const id = projectIdOf(req);
        const edit = parseBody(req, projectUpdateSchema);
        if (edit.folder) edit.folder = sandboxFolder(edit.folder);
        const written = await named(updateProject(base, uid, id, edit));
        const project = await getProject(base, uid, id);
        if (!project) throw new HttpError(404, "project not found");
        if (!written) throw new HttpError(409, "project_changed");
        return sentProject(project);
      }),
      mainSession("DELETE", "/api/projects/:project_id", async (req) => {
        requireProjects();
        const { chats } = parseParams(req, { query: { chats: textParam().default("keep") } }).query;
        const uid = requestAccountId(req);
        const done = await deleteProject(base, uid, projectIdOf(req), chats === "delete");
        if (!done) throw new HttpError(404, "project not found");
        await eraseProjectMemory(base, uid, done.key);
        return { archived: done.archived };
      }),
      mainSession("PUT", "/api/saved/chats/:chat_id/project", async (req) => {
        requireProjects();
        const { chat_id } = parseParams(req, { path: { chat_id: textParam() } }).path;
        const { project_id } = parseBody(req, chatProjectSchema);
        const archived = await setChatProject(base, requestAccountId(req), chat_id, project_id);
        if (archived === null) throw new HttpError(404, "chat or project not found");
        return { archived };
      }),
    ],
  };
}

export const module: CoreModule = { name: "projects", routes: (ctx) => projectRoutes(ctx.base) };
