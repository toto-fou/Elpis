// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/account-linking.ts — console › SSO OpenID Connect: prepared links (card "Accounts to link", chosen provider) and detaching an account. */
import { schemaReponseRattachementsPrepares } from "@elpis/contracts";
import type { CompteConsole, RattachementPrepare } from "@elpis/contracts";
import type { Ref } from "vue";

import type { BaseAdmin } from "./state";
import { serverError } from "./identity";
import type { createIdentity } from "./identity";
import { t } from "../../platform/i18n";

const BASE = "/api/admin/auth/providers";

interface PrelinkForm {
  user_id: number;
  expected: string;
  waiver: boolean;
}

const emptyPrelinkForm = (): PrelinkForm => ({ user_id: 0, expected: "", waiver: false });

export function createAccountLinking(b: BaseAdmin, identity: ReturnType<typeof createIdentity>) {
  const { vue, ctx, e, links, http } = b;
  const { computed, ref, watch } = vue;
  const { showToast } = ctx;
  const { authState } = identity;

  // ── Prepared links (SSO provider) ─────────────────────────────
  const prelinks: Ref<RattachementPrepare[]> = ref([]);
  const prelinksError = ref("");
  const prelinksBusy = ref(false);
  const prelinkForm: Ref<PrelinkForm> = ref(emptyPrelinkForm());
  const prelinkChoice = ref("");
  let prelinkSequence = 0;

  const prelinkAccounts = computed<CompteConsole[]>(() => e.usersList.value.filter((u) => !u.identity));
  const prelinkAccount = computed(
    () => e.usersList.value.find((u) => u.id === prelinkForm.value.user_id) ?? null,
  );
  const prelinkAdmin = computed(() => [1, 2].includes(Number(prelinkAccount.value?.is_admin)));

  const providers = computed(() => authState.value?.providers ?? []);
  /** Provider of the card on the SSO page: the choice, or the only one registered; `null` otherwise. */
  const prelinkId = computed<string | null>(() => {
    if (e.adminTab.value !== "oidc") return null;
    const list = providers.value;
    if (list.some((p) => p.id === prelinkChoice.value)) return prelinkChoice.value;
    return list.length === 1 ? (list[0]?.id ?? null) : null;
  });
  const prelinkProvider = computed({
    get: (): string => prelinkId.value ?? "",
    set: (v: string) => {
      prelinkChoice.value = v;
    },
  });
  /** Why the card is greyed out (empty text: available). */
  const prelinkReason = computed(() => {
    if (providers.value.length === 0) return t("admin:sso.attach.no_source");
    return prelinkId.value === null ? t("admin:sso.attach.choose_source") : "";
  });

  async function prelinksLoad(): Promise<void> {
    const id = prelinkId.value;
    if (id === null) return;
    const me = ++prelinkSequence;
    const r = await http.request(
      `${BASE}/${encodeURIComponent(id)}/prelinks`,
      {},
      { schema: schemaReponseRattachementsPrepares },
    );
    if (me !== prelinkSequence) return;
    if (r.type === "ok") {
      prelinks.value = r.value.items;
      prelinksError.value = "";
    } else prelinksError.value = serverError(r) ?? "";
  }

  // Another provider: list and form restart from zero; state re-read (save, activation): list re-read.
  watch([prelinkId, authState], ([id], [before]) => {
    if (id !== before) {
      prelinkSequence += 1;
      prelinks.value = [];
      prelinksError.value = "";
      prelinkForm.value = emptyPrelinkForm();
      if (id !== null && e.usersList.value.length === 0) void links.loadUsers();
    }
    if (id !== null) void prelinksLoad();
  });

  /** An administrator or moderator never gets the waiver: the box is cleared with them. */
  watch(
    () => prelinkForm.value.user_id,
    () => {
      if (prelinkAdmin.value) prelinkForm.value.waiver = false;
    },
  );

  const prelinkReady = computed(() => {
    const f = prelinkForm.value;
    return prelinkId.value !== null && f.user_id > 0 && f.expected.trim() !== "";
  });

  async function prelinkAdd(): Promise<void> {
    const id = prelinkId.value;
    const f = prelinkForm.value;
    if (id === null || prelinksBusy.value || !prelinkReady.value) return;
    const admin = prelinkAdmin.value;
    if (
      admin &&
      !(await ctx.openConfirm(
        t("admin:sso.attach.privileged_title"),
        t("admin:sso.attach.privileged_body", { name: prelinkAccount.value?.username ?? "" }),
        false,
        t("admin:sso.attach.link"),
      ))
    )
      return;
    prelinksBusy.value = true;
    prelinksError.value = "";
    try {
      const r = await http.request(
        `${BASE}/${encodeURIComponent(id)}/prelinks`,
        { method: "POST" },
        {
          json: {
            user_id: f.user_id,
            expected: f.expected.trim(),
            waiver: admin ? false : f.waiver,
            confirm_admin: admin,
          },
        },
      );
      if (r.type !== "ok") {
        prelinksError.value = serverError(r) ?? "";
        return;
      }
      prelinkForm.value = emptyPrelinkForm();
      showToast(t("admin:sso.attach.link_prepared"), "success");
      await prelinksLoad();
    } finally {
      prelinksBusy.value = false;
    }
  }

  async function prelinkDelete(p: RattachementPrepare): Promise<void> {
    const id = prelinkId.value;
    if (id === null || prelinksBusy.value) return;
    const ok = await ctx.openConfirm(
      t("admin:sso.attach.delete_link_title"),
      t("admin:sso.attach.delete_link_body", {
        name: p.username ?? t("admin:sso.attach.deleted_account"),
      }),
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    prelinksBusy.value = true;
    prelinksError.value = "";
    try {
      const r = await http.request(`${BASE}/${encodeURIComponent(id)}/prelinks/${p.id}`, {
        method: "DELETE",
      });
      if (r.type !== "ok") prelinksError.value = serverError(r) ?? "";
      else await prelinksLoad();
    } finally {
      prelinksBusy.value = false;
    }
  }

  // ── Detaching an account ──────────────────────────────────────────
  const detachTarget: Ref<CompteConsole | null> = ref(null);
  const detachPassword = ref("");
  const detachError = ref("");
  const detachBusy = ref(false);

  function detachOpen(u: CompteConsole): void {
    if (!u.identity || u.id === b.refs.user.value?.id) return;
    detachTarget.value = u;
    detachPassword.value = "";
    detachError.value = "";
  }
  function detachClose(): void {
    detachTarget.value = null;
    detachPassword.value = "";
    detachError.value = "";
  }
  async function detachConfirm(): Promise<void> {
    const u = detachTarget.value;
    if (!u || detachBusy.value || detachPassword.value === "") return;
    detachBusy.value = true;
    detachError.value = "";
    try {
      const r = await http.request(
        `/api/admin/users/${u.id}/identity/detach`,
        { method: "POST" },
        { json: { new_password: detachPassword.value } },
      );
      if (r.type !== "ok") {
        detachError.value = serverError(r) ?? "";
        return;
      }
      detachClose();
      showToast(t("admin:sso.attach.detached", { username: u.username }), "success");
      await links.loadUsers();
    } finally {
      detachBusy.value = false;
    }
  }

  return {
    prelinks,
    prelinksError,
    prelinksBusy,
    prelinkForm,
    prelinkProvider,
    prelinkReason,
    prelinkAccounts,
    prelinkAdmin,
    prelinkReady,
    prelinkAdd,
    prelinkDelete,
    detachTarget,
    detachPassword,
    detachError,
    detachBusy,
    detachOpen,
    detachClose,
    detachConfirm,
  };
}
