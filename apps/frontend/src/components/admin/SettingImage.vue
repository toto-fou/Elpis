<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SettingImage.vue — picture kept in the settings: chosen on this computer, cropped when it has to be square, or removed. -->
<script setup lang="ts">
import { shallowRef } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import ImageCropper from "../common/ImageCropper.vue";

const props = defineProps<{ id: string; crop?: boolean | undefined }>();
const value = defineModel<string>({ required: true });
const HEAVY = 1024 * 1024;

const adm = useAdminDomain();
const toCrop = shallowRef<File | null>(null);

function keep(file: File): void {
  toCrop.value = null;
  if (file.size > HEAVY) adm.notify(t("admin:settings.heavy_image"), "warning");
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === "string") value.value = reader.result;
  };
  reader.readAsDataURL(file);
}
/** The field is emptied, so that the same file can be chosen again. */
function choose(event: Event): void {
  const field = event.target as HTMLInputElement;
  const file = field.files?.[0];
  field.value = "";
  if (!file) return;
  if (props.crop) toCrop.value = file;
  else keep(file);
}
function refuse(message: string): void {
  toCrop.value = null;
  adm.notify(message, "error");
}
</script>

<template>
  <img v-if="value" :src="value" alt="" class="sv-picture" />
  <span class="adm-btn adm-tool sv-file">
    {{ value ? t("admin:fields.replace") : t("admin:fields.choose_image") }}
    <input :id="id" type="file" accept="image/*" @change="choose" />
  </span>
  <button v-if="value" type="button" class="adm-btn adm-btn--quiet" @click="value = ''">
    {{ t("common:actions.remove") }}
  </button>
  <ImageCropper
    v-if="crop"
    :file="toCrop"
    :heading="t('admin:settings.crop')"
    shape="round"
    file-name="logo"
    @confirm="keep"
    @cancel="toCrop = null"
    @error="refuse"
  />
</template>
