// SPDX-License-Identifier: MIT
/** apps/core/test/native-layer-replies.ts — a reply recorded on the Python-shaped HTTP layer, written as the native layer gives it: the 422 list in the shared layer's words, the one 400 of an unreadable body. */

/** The French message of the native layer for the Pydantic error types the recordings hold. */
const MESSAGES: Readonly<Record<string, string>> = {
  missing: "field required",
  int_parsing: "invalid type (integer expected)",
  int_type: "invalid type (integer expected)",
  float_parsing: "invalid type (number expected)",
  bool_parsing: "invalid type (boolean expected)",
  bool_type: "invalid type (boolean expected)",
  string_type: "invalid type (text expected)",
  list_type: "invalid type (list expected)",
  model_attributes_type: "invalid type (object expected)",
  dict_type: "invalid type (object expected)",
};

const UNREADABLE = JSON.stringify({ detail: "Invalid JSON body." });

interface RecordedItem {
  readonly type: string;
  readonly loc: readonly (string | number)[];
  readonly msg?: string;
  readonly input?: unknown;
}

function isRecordedList(detail: unknown): detail is RecordedItem[] {
  return (
    Array.isArray(detail) &&
    detail.every(
      (i: unknown) =>
        i !== null &&
        typeof i === "object" &&
        typeof Reflect.get(i, "type") === "string" &&
        Array.isArray(Reflect.get(i, "loc")),
    )
  );
}

/** One item in the native layer's words; an item already in them (its input never echoed) is kept. */
function nativeItem(i: RecordedItem): RecordedItem {
  const msg = MESSAGES[i.type];
  if (msg !== undefined) return { type: "invalid_type", loc: i.loc, msg, input: null };
  if (i.input === null && !Object.hasOwn(i, "ctx")) return i;
  throw new Error(`recorded 422 type without a native message: ${i.type}`);
}

/** `body` (the recorded JSON text) as the native layer writes it for `status`; a reply that is neither a recorded 422 list nor an unreadable-body 400 is returned as is. */
function nativeReply(status: number, body: string): { status: number; body: string } {
  if (
    status === 400 &&
    /^\{"detail":"(Corps JSON invalide : .*|There was an error parsing the body)"\}$/su.test(body)
  )
    return { status: 400, body: UNREADABLE };
  if (status !== 422) return { status, body };
  const parsed: unknown = JSON.parse(body);
  const detail: unknown =
    parsed !== null && typeof parsed === "object" ? Reflect.get(parsed, "detail") : undefined;
  if (!isRecordedList(detail)) return { status, body };
  if (detail.some((i) => i.type === "json_invalid")) return { status: 400, body: UNREADABLE };
  return { status, body: JSON.stringify({ detail: detail.map(nativeItem) }) };
}

/** A recorded step reply (`statut`, `corps`, other keys kept) as the native layer gives it. */
export function nativeLayerReply<T extends { readonly statut: number; readonly corps: string }>(
  recorded: T,
): T {
  const { status, body } = nativeReply(recorded.statut, recorded.corps);
  return { ...recorded, statut: status, corps: body };
}
