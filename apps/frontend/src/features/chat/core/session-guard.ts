// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/session-guard.ts — tells whether the session that started a request is still the live one (a soft fetch returns null on 401 and during logout). */

export interface SessionGenerations {
  readonly generation: number;
  estCourante(generation: number): boolean;
}

/** Captures the current user and session generation; the returned check is true only while both are unchanged and a user is logged in. */
export function captureSessionGuard(
  readUser: (() => unknown) | undefined,
  session?: SessionGenerations | null,
): () => boolean {
  if (!readUser) return () => true;
  const idOf = (u: unknown): unknown => (u && typeof u === "object" ? (u as { id?: unknown }).id : u);
  const first = readUser();
  const firstId = idOf(first);
  const generation = session?.generation;
  return () => {
    const now = readUser();
    return (
      !!now &&
      !!first &&
      idOf(now) === firstId &&
      (!session || generation === undefined || session.estCourante(generation))
    );
  };
}
