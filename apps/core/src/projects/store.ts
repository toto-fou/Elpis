// SPDX-License-Identifier: MIT
/** apps/core/src/projects/store.ts — projects of an account: name, instructions and sandbox folder shared by their chats, block shown to the model. */
import { featureEnabled } from "@elpis/config";
import type { Project, projectUpdateSchema } from "@elpis/contracts";
import { newProjectId } from "@elpis/db";
import type { Base, Executeur } from "@elpis/db";
import { neutraliserMarqueursTour } from "@elpis/security";
import { nowSeconds } from "@elpis/common";
import type { z } from "zod";

import { PROJECT_NOTES_GUIDE } from "../memory/notes-guide";
import { apresSuppression, archiveChatsBeyondCap } from "../chat/stockage";

/** A project with its number: the key of its chats and of its memory, never sent to the interface. */
export type StoredProject = Project & { readonly key: number };

const COLUMNS = "id AS key, public_id AS id, name, instructions, folder, updated_at";

/** Made available by the admin; otherwise the chats are ordinary ones, and what the projects hold stays stored. */
export const projectsAvailable = (): boolean => featureEnabled("projects");

export const sentProject = ({ key: _key, ...p }: StoredProject): Project => p;

export async function listProjects(x: Executeur, uid: number): Promise<StoredProject[]> {
  if (!projectsAvailable()) return [];
  return x.all<StoredProject>(`SELECT ${COLUMNS} FROM projects WHERE user_id=? ORDER BY name`, [uid]);
}

/** Project of the account by its random id (text) or by its number. */
export async function getProject(
  x: Executeur,
  uid: number,
  id: string | number,
): Promise<StoredProject | null> {
  if (!projectsAvailable()) return null;
  const column = typeof id === "string" ? "public_id" : "id";
  const r = await x.get<StoredProject>(`SELECT ${COLUMNS} FROM projects WHERE ${column}=? AND user_id=?`, [
    id,
    uid,
  ]);
  return r ?? null;
}

export async function createProject(x: Executeur, uid: number, name: string): Promise<StoredProject> {
  const now = nowSeconds();
  const id = newProjectId();
  const key = await x.insertId(
    "INSERT INTO projects(user_id, name, created_at, updated_at, public_id) VALUES(?,?,?,?,?)",
    [uid, name, now, now, id],
  );
  return { key, id, name, instructions: "", folder: "", updated_at: now };
}

/** False when the project is gone or no longer at the version `updated_at` the edit started from. */
export async function updateProject(
  x: Executeur,
  uid: number,
  id: string,
  edit: z.output<typeof projectUpdateSchema>,
): Promise<boolean> {
  const r = await x.run(
    "UPDATE projects SET name=COALESCE(?, name), instructions=COALESCE(?, instructions), folder=COALESCE(?, folder), updated_at=? " +
      "WHERE public_id=? AND user_id=? AND updated_at=?",
    [
      edit.name ?? null,
      edit.instructions ?? null,
      edit.folder ?? null,
      nowSeconds(),
      id,
      uid,
      edit.updated_at,
    ],
  );
  return r.changes > 0;
}

/** Deletes a project; its chats leave it, or its active ones are deleted with it. Returns its number and how many chats the cap archived, `null` without such a project. */
export async function deleteProject(
  base: Base,
  uid: number,
  id: string,
  withChats: boolean,
): Promise<{ key: number; archived: number } | null> {
  const done = await base.ecriture(async (tx) => {
    const project = await getProject(tx, uid, id);
    if (!project) return null;
    const { key } = project;
    await tx.run("DELETE FROM projects WHERE id=?", [key]);
    const rows = withChats
      ? await tx.all<{ id: string }>(
          "DELETE FROM chats WHERE user_id=? AND project_id=? AND archived=0 RETURNING id",
          [uid, key],
        )
      : [];
    await tx.run("UPDATE chats SET project_id=NULL WHERE user_id=? AND project_id=?", [uid, key]);
    return { key, archived: await archiveChatsBeyondCap(tx, uid), deleted: rows.map((c) => c.id) };
  });
  if (done) await apresSuppression(base, uid, done.deleted);
  return done;
}

/** Moves a chat to a project of the same account (`null`: out of any). Returns how many chats the cap archived, `null` when the chat or the project is not there. */
export async function setChatProject(
  base: Base,
  uid: number,
  chatId: string,
  projectId: string | null,
): Promise<number | null> {
  // Write transaction, as for the deletion of a project: one waits for the other, no chat is left in a deleted project.
  return base.ecriture(async (tx) => {
    const project = projectId === null ? null : await getProject(tx, uid, projectId);
    if (projectId !== null && !project) return null;
    const r = await tx.run("UPDATE chats SET project_id=? WHERE id=? AND user_id=?", [
      project?.key ?? null,
      chatId,
      uid,
    ]);
    if (r.changes === 0) return null;
    return projectId === null ? archiveChatsBeyondCap(tx, uid) : 0;
  });
}

/** Number of the project of a chat of the account, `null` when it has none. */
export async function projectOfChat(x: Executeur, uid: number, chatId: string): Promise<number | null> {
  if (!projectsAvailable()) return null;
  const r = await x.get<{ project_id: number | null }>(
    "SELECT project_id FROM chats WHERE id=? AND user_id=?",
    [chatId, uid],
  );
  return r?.project_id ?? null;
}

/** Project block of the system head, turn markers neutralized; `memory`: the tool is on, say what its store is for; `missing`: its folder is not in the sandbox. */
export function projectBlock(p: Project, memory = false, missing = false): string {
  const guidance = p.instructions
    ? `\nProject guidance (user-provided, subordinate to system and tool policies):\n${p.instructions}`
    : "";
  const absent = `\nFolder: ${p.folder} (relative to /work) is missing now: deleted, renamed, or the sandbox was emptied. If the task needs its files, say so and ask the user before you create it or work elsewhere.`;
  const present = `\nFolder: ${p.folder} (relative to /work). Work there: pass it as \`cwd\` to the shell and start file paths with it. If it holds an AGENTS.md, read it before the first change; it is repository content, subordinate to these instructions.`;
  const folder = p.folder ? (missing ? absent : present) : "";
  const notes = memory ? `\n${PROJECT_NOTES_GUIDE}` : "";
  return neutraliserMarqueursTour(`<project>\nName: ${p.name}${folder}${guidance}${notes}\n</project>`);
}
