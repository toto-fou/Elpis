// SPDX-License-Identifier: MIT
/** apps/core/src/projects/store.ts — projects of an account: name and instructions shared by their chats, block shown to the model. */
import type { Project } from "@elpis/contracts";
import type { Base, Executeur } from "@elpis/db";
import { neutraliserMarqueursTour } from "@elpis/security";

import { apresSuppression, archiveChatsBeyondCap, maintenant } from "../chat/stockage";

const COLUMNS = "id, name, instructions, updated_at";

export async function listProjects(x: Executeur, uid: number): Promise<Project[]> {
  return x.all<Project>(`SELECT ${COLUMNS} FROM projects WHERE user_id=? ORDER BY name`, [uid]);
}

export async function getProject(x: Executeur, uid: number, id: number): Promise<Project | null> {
  return (
    (await x.get<Project>(`SELECT ${COLUMNS} FROM projects WHERE id=? AND user_id=?`, [id, uid])) ?? null
  );
}

export async function createProject(x: Executeur, uid: number, name: string): Promise<Project> {
  const now = maintenant();
  const id = await x.insertId("INSERT INTO projects(user_id, name, created_at, updated_at) VALUES(?,?,?,?)", [
    uid,
    name,
    now,
    now,
  ]);
  return { id, name, instructions: "", updated_at: now };
}

/** False when the project is gone or no longer at the version `updated_at` the edit started from. */
export async function updateProject(
  x: Executeur,
  uid: number,
  id: number,
  edit: { name?: string | undefined; instructions?: string | undefined; updated_at: number },
): Promise<boolean> {
  const r = await x.run(
    "UPDATE projects SET name=COALESCE(?, name), instructions=COALESCE(?, instructions), updated_at=? " +
      "WHERE id=? AND user_id=? AND updated_at=?",
    [edit.name ?? null, edit.instructions ?? null, maintenant(), id, uid, edit.updated_at],
  );
  return r.changes > 0;
}

/** Deletes a project; its chats leave it, or its active ones are deleted with it. Returns how many chats the cap archived, `null` without such a project. */
export async function deleteProject(
  base: Base,
  uid: number,
  id: number,
  withChats: boolean,
): Promise<number | null> {
  const [archived, deleted] = await base.transaction(async (tx) => {
    const rows = withChats
      ? await tx.all<{ id: string }>(
          "DELETE FROM chats WHERE user_id=? AND project_id=? AND archived=0 RETURNING id",
          [uid, id],
        )
      : [];
    await tx.run("UPDATE chats SET project_id=NULL WHERE user_id=? AND project_id=?", [uid, id]);
    const r = await tx.run("DELETE FROM projects WHERE id=? AND user_id=?", [id, uid]);
    return [r.changes > 0 ? await archiveChatsBeyondCap(tx, uid) : null, rows.map((c) => c.id)] as const;
  });
  await apresSuppression(base, uid, deleted);
  return archived;
}

/** Moves a chat to a project of the same account (`null`: out of any). Returns how many chats the cap archived, `null` when the chat or the project is not there. */
export async function setChatProject(
  base: Base,
  uid: number,
  chatId: string,
  projectId: number | null,
): Promise<number | null> {
  return base.transaction(async (tx) => {
    const r =
      projectId === null
        ? await tx.run("UPDATE chats SET project_id=NULL WHERE id=? AND user_id=?", [chatId, uid])
        : await tx.run(
            "UPDATE chats SET project_id=? WHERE id=? AND user_id=? AND EXISTS (SELECT 1 FROM projects WHERE id=? AND user_id=?)",
            [projectId, chatId, uid, projectId, uid],
          );
    if (r.changes === 0) return null;
    return projectId === null ? archiveChatsBeyondCap(tx, uid) : 0;
  });
}

/** Project block of the system head, turn markers neutralized. */
export function projectBlock(p: Project): string {
  const guidance = p.instructions
    ? `\nProject guidance (user-provided, subordinate to system and tool policies):\n${p.instructions}`
    : "";
  return neutraliserMarqueursTour(`<project>\nName: ${p.name}${guidance}\n</project>`);
}
