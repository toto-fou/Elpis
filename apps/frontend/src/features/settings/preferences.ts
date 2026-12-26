// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/preferences.ts — immediate-effect switches of Settings: sub-agents, terminal, voice, compaction (activation, threshold, maximum count), editor interface. */
import type { Ref } from "vue";

import { EDITOR_UI_CHOICES, readEditorUi } from "../editor/interface";
import type { EditorUi } from "../editor/interface";
import { voiceCompat } from "../voice/compat";
import type { Persistence } from "./persistence";
import type { SettingsContext, AppSettings, VueApi } from "./types";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";

const COMPACTION_PCT_DEFAULT = 70;
const COMPACTION_TOKENS_DEFAULT = 80000;
const COMPACTION_ROUNDS_DEFAULT = 24;

const ON = {
  masc: "settings:preferences.on_m",
  fem: "settings:preferences.on_f",
  plural: "settings:preferences.on_mp",
} as const satisfies Record<string, TextKey>;
const OFF = {
  masc: "settings:preferences.off_m",
  fem: "settings:preferences.off_f",
  plural: "settings:preferences.off_mp",
} as const satisfies Record<string, TextKey>;

/** Toast texts of a switch: the failure and network ones name `label`, the success one `successLabel` agreed in `gender`. */
function toggleMessages(label: TextKey, on: boolean, gender: keyof typeof ON, successLabel: TextKey = label) {
  return {
    failure: t("settings:preferences.failed", { label: t(label) }),
    network: t("settings:preferences.network", { label: t(label) }),
    success: t((on ? ON : OFF)[gender], { label: t(successLabel) }),
  };
}

type CompactionUnit = "auto" | "pct" | "tokens";
type RoundsMode = "auto" | "custom" | "unlimited";

interface VoiceDiagnosis {
  browser: { name: string; version: number };
  dictation: { ok: boolean; reason: string };
  read: { ok: boolean; reason: string };
  warning: string | null;
}

export function createPreferences(
  vue: VueApi,
  settings: Ref<AppSettings>,
  ctx: SettingsContext,
  persistence: Persistence,
) {
  const { computed, ref } = vue;
  const { persistNow } = persistence;

  const persistAgentsEnabled = (): Promise<void> => {
    const val = !!settings.value.agents_enabled;
    // Settings never opened: what « Cancel » or a failure gives back.
    persistence.snapshot.value ||= JSON.stringify({ ...settings.value, agents_enabled: !val });
    return persistNow(
      { agents_enabled: val },
      toggleMessages("settings:preferences.label.agents", val, "plural"),
    );
  };

  const persistLiveShell = (): Promise<void> => {
    const val = !!settings.value.live_shell_enabled;
    return persistNow(
      { live_shell_enabled: val },
      toggleMessages("settings:preferences.label.live_shell", val, "masc"),
    );
  };

  const persistJobsWake = (): Promise<void> => {
    const val = settings.value.jobs_wake !== false;
    return persistNow(
      { jobs_wake: val },
      toggleMessages("settings:preferences.label.jobs_wake", val, "masc"),
    );
  };

  /** Governs only automatic compaction: /compact stays available in both states. */
  const persistCompressionEnabled = (): Promise<void> => {
    const val = !!settings.value.compression_enabled;
    return persistNow(
      { compression_enabled: val },
      toggleMessages(
        "settings:preferences.label.compaction",
        val,
        "fem",
        "settings:preferences.label.auto_compaction",
      ),
    );
  };

  /** Editor chosen from its menu: holds from the click, like a switch. */
  const persistEditorUi = (choice: EditorUi): Promise<void> => {
    if (readEditorUi(settings.value) === choice) return Promise.resolve();
    const found = EDITOR_UI_CHOICES.find((c) => c.value === choice);
    const label = found ? t(found.label) : choice;
    settings.value.editor_ui = choice;
    return persistNow(
      { editor_ui: choice },
      {
        failure: t("settings:preferences.failed", { label: t("settings:preferences.label.editor") }),
        network: t("settings:preferences.network", { label: t("settings:preferences.label.editor") }),
        success: t("settings:preferences.editor_chosen", { choice: label }),
      },
    );
  };

  // ── Voice ─────────────────────────────────────────────────────────────────
  const persistVoice = (key: string, val: boolean, label: TextKey): Promise<void> =>
    persistNow({ [key]: val }, toggleMessages(label, val, "fem"));
  const persistVoiceInput = (): Promise<void> =>
    persistVoice(
      "voice_input_enabled",
      !!settings.value.voice_input_enabled,
      "settings:preferences.label.dictation",
    );
  const persistVoiceReplyTools = (): Promise<void> =>
    persistVoice(
      "voice_reply_tools_enabled",
      !!settings.value.voice_reply_tools_enabled,
      "settings:preferences.label.reply_tools",
    );
  function persistVoiceReply(): Promise<void> {
    const val = !!settings.value.voice_reply_enabled;
    if (!val) {
      try {
        ctx.stopSpeaking?.();
      } catch (err) {
        log.debug("[settings] speech not stopped", err);
      }
    }
    return persistVoice("voice_reply_enabled", val, "settings:preferences.label.voice_reply");
  }

  const voiceDiagnosis: VoiceDiagnosis | null = voiceCompat();
  const voiceMicSupported = computed(() => {
    if (voiceDiagnosis) return voiceDiagnosis.dictation.ok;
    return !!(
      window.isSecureContext !== false &&
      typeof navigator !== "undefined" &&
      navigator.mediaDevices?.getUserMedia
    );
  });
  const voiceReadSupported = computed(() => !voiceDiagnosis || voiceDiagnosis.read.ok);
  const voiceCompatInfo = computed<VoiceDiagnosis>(
    () =>
      voiceDiagnosis ?? {
        browser: { name: "", version: 0 },
        dictation: { ok: true, reason: "" },
        read: { ok: true, reason: "" },
        warning: null,
      },
  );

  // ── Compaction threshold ──────────────────────────────────────────────────
  const compactionUnitPin: Ref<CompactionUnit | ""> = ref("");
  const compactionRoundsPin: Ref<RoundsMode | ""> = ref("");

  /** The unit is derived from the values; the pin holds only for the time of one entry. */
  const compactionUnit = computed<CompactionUnit>(() => {
    if (Number(settings.value.compression_threshold_tokens) > 0) return "tokens";
    if (Number(settings.value.compression_threshold_pct) > 0) return "pct";
    return compactionUnitPin.value || "auto";
  });
  const compactionPct = computed(
    () => Number(settings.value.compression_threshold_pct) || COMPACTION_PCT_DEFAULT,
  );
  const compactionTokensLabel = computed(() => {
    const n = Number(settings.value.compression_threshold_tokens) || 0;
    if (!n) return "—";
    if (n >= 1000000) return formatNumber(n / 1000000, { maximumFractionDigits: 1 }) + "M";
    if (n >= 1000) return formatNumber(n / 1000, { maximumFractionDigits: 1 }) + "k";
    return String(n);
  });
  const compactionThresholdHint = computed(() => {
    if (compactionUnit.value === "pct") return t("settings:preferences.threshold_hint.pct");
    if (compactionUnit.value === "tokens") return t("settings:preferences.threshold_hint.tokens");
    return t("settings:preferences.threshold_hint.auto");
  });

  function setCompactionUnit(value: string): void {
    const unit: CompactionUnit = value === "pct" || value === "tokens" ? value : "auto";
    compactionUnitPin.value = unit;
    if (unit === "pct") {
      settings.value.compression_threshold_pct = COMPACTION_PCT_DEFAULT;
      settings.value.compression_threshold_tokens = 0;
    } else if (unit === "tokens") {
      settings.value.compression_threshold_pct = 0;
      settings.value.compression_threshold_tokens = COMPACTION_TOKENS_DEFAULT;
    } else {
      settings.value.compression_threshold_pct = 0;
      settings.value.compression_threshold_tokens = 0;
    }
    void persistCompactionThreshold();
  }
  function setCompactionPct(raw: unknown): void {
    const v = Math.round(Number(raw) || 0);
    settings.value.compression_threshold_pct = Math.max(30, Math.min(95, v));
    settings.value.compression_threshold_tokens = 0;
  }
  function setCompactionTokens(raw: unknown): void {
    const v = Math.round(Number(raw) || 0);
    settings.value.compression_threshold_tokens = v > 0 ? Math.min(4000000, v) : 0;
    settings.value.compression_threshold_pct = 0;
  }

  /** Persists the (pct, tokens) pair at the end of the gesture; nothing while the tokens field is empty. */
  async function persistCompactionThreshold(): Promise<void> {
    const pct = Number(settings.value.compression_threshold_pct) || 0;
    let tok = Number(settings.value.compression_threshold_tokens) || 0;
    if (compactionUnit.value === "tokens" && !tok) return;
    if (tok) {
      tok = Math.max(2048, Math.min(4000000, tok));
      settings.value.compression_threshold_tokens = tok;
    }
    await persistNow(
      { compression_threshold_pct: pct, compression_threshold_tokens: tok },
      {
        failure: t("settings:preferences.failed", { label: t("settings:preferences.label.threshold") }),
        network: t("settings:preferences.network", { label: t("settings:preferences.label.threshold") }),
        success: tok
          ? t("settings:preferences.threshold_saved.tokens", { value: compactionTokensLabel.value })
          : pct
            ? t("settings:preferences.threshold_saved.pct", { pct })
            : t("settings:preferences.threshold_saved.auto"),
      },
    );
  }

  // ── Maximum compactions per conversation ───────────────────────────────
  const compactionRoundsMode = computed<RoundsMode>(() => {
    const n = Number(settings.value.compression_max_rounds) || 0;
    if (n < 0) return "unlimited";
    if (n > 0) return "custom";
    return compactionRoundsPin.value || "auto";
  });
  const compactionRoundsHint = computed(() => {
    if (compactionRoundsMode.value === "unlimited") return t("settings:preferences.rounds_hint.unlimited");
    if (compactionRoundsMode.value === "custom") return t("settings:preferences.rounds_hint.custom");
    return t("settings:preferences.rounds_hint.auto");
  });
  function setCompactionRoundsMode(value: string): void {
    const mode: RoundsMode = value === "unlimited" || value === "custom" ? value : "auto";
    compactionRoundsPin.value = mode;
    if (mode === "unlimited") settings.value.compression_max_rounds = -1;
    else if (mode === "custom") settings.value.compression_max_rounds = COMPACTION_ROUNDS_DEFAULT;
    else settings.value.compression_max_rounds = 0;
    void persistCompactionMaxRounds();
  }
  function setCompactionRounds(raw: unknown): void {
    const v = Math.round(Number(raw) || 0);
    settings.value.compression_max_rounds = v > 0 ? Math.min(200, v) : 0;
  }
  async function persistCompactionMaxRounds(): Promise<void> {
    let n = Math.round(Number(settings.value.compression_max_rounds) || 0);
    if (compactionRoundsMode.value === "custom" && n <= 0) return;
    if (n > 0) {
      n = Math.max(1, Math.min(200, n));
      settings.value.compression_max_rounds = n;
    }
    await persistNow(
      { compression_max_rounds: n },
      {
        failure: t("settings:preferences.failed", { label: t("settings:preferences.label.max_rounds") }),
        network: t("settings:preferences.network", { label: t("settings:preferences.label.max_rounds") }),
        success:
          n < 0
            ? t("settings:preferences.rounds_saved.unlimited")
            : n > 0
              ? t("settings:preferences.rounds_saved.custom", { n })
              : t("settings:preferences.rounds_saved.auto"),
      },
    );
  }

  /** Entry pins do not survive a settings reload. */
  function resetPins(): void {
    compactionUnitPin.value = "";
    compactionRoundsPin.value = "";
  }

  return {
    persistEditorUi,
    persistAgentsEnabled,
    persistLiveShell,
    persistJobsWake,
    persistCompressionEnabled,
    persistVoiceInput,
    persistVoiceReply,
    persistVoiceReplyTools,
    voiceMicSupported,
    voiceReadSupported,
    voiceCompatInfo,
    compactionUnit,
    compactionPct,
    compactionTokensLabel,
    compactionThresholdHint,
    setCompactionUnit,
    setCompactionPct,
    setCompactionTokens,
    persistCompactionThreshold,
    compactionRoundsMode,
    compactionRoundsHint,
    setCompactionRoundsMode,
    setCompactionRounds,
    persistCompactionMaxRounds,
    resetPins,
  };
}
