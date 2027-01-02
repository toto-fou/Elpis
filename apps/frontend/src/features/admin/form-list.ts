// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/form-list.ts — a list whose rows are edited in place and saved with their page, each on its own: the engines and the MCP servers shared with the accounts. */
import type { Ref } from "vue";
import type { ZodType } from "zod";

import type { TextKey } from "../../platform/i18n";
import { saveRefusal, send } from "./failure";
import type { BaseAdmin, BlockId, Saved } from "./state";

/** The row being added: it holds only what is typed. */
export const NEW_ROW = "new";

interface ListOptions<Form> {
  readonly block: BlockId;
  readonly forms: Ref<Record<string, Partial<Form>>>;
  /** Where the rows are kept, and one of them. */
  readonly url: (id?: string) => string;
  /** Reads the id of a row just added. */
  readonly added: ZodType<string>;
  readonly body: (form: Partial<Form>) => object;
  /** Why a row cannot be sent as it is, `""` when it can. */
  readonly lacking: (id: string) => string;
  /** Reads the rows again. */
  readonly load: () => Promise<void>;
  readonly opening?: (id: string) => void;
}

export function createFormList<Form extends object>(
  b: BaseAdmin,
  { block, forms, url, added, body, lacking, load, opening }: ListOptions<Form>,
) {
  const { vue, e, http, links } = b;
  const opened = vue.ref("");

  const kept = (): Record<string, Form> =>
    JSON.parse(e.adminPristine.value[block] ?? "{}") as Record<string, Form>;
  const keep = (saved: Record<string, Form>): void => {
    e.adminPristine.value[block] = JSON.stringify(saved);
  };
  function drop(id: string): void {
    const { [id]: _dropped, ...others } = forms.value;
    forms.value = others;
    if (opened.value === id) opened.value = "";
  }

  /** Takes in the rows of the server; one edited meanwhile keeps its edit, still to be saved. */
  function take(saved: Record<string, Form>): void {
    const before = kept();
    const next: Record<string, Partial<Form>> = {};
    for (const [id, form] of Object.entries(saved)) {
      const edited = forms.value[id];
      next[id] = edited && JSON.stringify(edited) !== JSON.stringify(before[id]) ? edited : { ...form };
    }
    if (forms.value[NEW_ROW]) next[NEW_ROW] = forms.value[NEW_ROW];
    forms.value = next;
    keep(saved);
  }

  /** Unfolds a row, or folds it back: the one being added goes away with nothing in it. */
  function show(id: string, open: boolean): void {
    if (open) {
      opened.value = id;
      opening?.(id);
      return;
    }
    if (opened.value === id) opened.value = "";
    if (id === NEW_ROW && !Object.values(forms.value[id] ?? {}).some(Boolean)) drop(id);
  }
  function add(): void {
    forms.value[NEW_ROW] ??= {};
    opened.value = NEW_ROW;
  }
  // Its addition cancelled in the save bar, the row has nothing left.
  vue.watch(
    () => Object.keys(forms.value[NEW_ROW] ?? {}).length,
    (now, before) => {
      if (before && !now && forms.value[NEW_ROW]) drop(NEW_ROW);
    },
  );

  /** One row refused leaves the others saved. */
  async function save(): Promise<Saved> {
    let refusal: string | null | undefined;
    let fresh: { readonly id: string; readonly sent: string } | undefined;
    for (const [id, form] of Object.entries(forms.value)) {
      const saved = kept();
      const sent = JSON.stringify(form);
      if (sent === JSON.stringify(saved[id])) continue;
      const lack = lacking(id);
      if (lack) {
        refusal = lack;
        opened.value = id;
        continue;
      }
      const adding = id === NEW_ROW;
      const call = { json: body(form), schema: adding ? added : undefined };
      const r = await http.request(url(adding ? undefined : id), { method: adding ? "POST" : "PUT" }, call);
      if (r.type !== "ok") refusal = saveRefusal(r);
      else if (adding) fresh = { id: r.value!, sent };
      else keep({ ...saved, [id]: JSON.parse(sent) as Form });
    }
    await load();
    if (fresh) {
      // What was typed while it was being added is still to be saved.
      const typed = forms.value[NEW_ROW];
      if (typed && JSON.stringify(typed) !== fresh.sent)
        forms.value[fresh.id] = { ...forms.value[fresh.id], ...typed };
      drop(NEW_ROW);
      show(fresh.id, true);
    }
    return refusal === undefined ? { held: e.adminPristine.value[block] } : { refusal };
  }

  /** Takes a row out, once `agreed` when the server holds it. */
  async function remove(id: string, agreed: () => Promise<boolean>, refusal: TextKey): Promise<void> {
    if (id !== NEW_ROW) {
      if (!(await agreed()) || !(await send(b, "DELETE", url(id), refusal, { detail: true }))) return;
    }
    drop(id);
    if (id !== NEW_ROW) await load();
    void links.loadOverview();
  }

  return { opened, take, show, add, save, remove };
}
