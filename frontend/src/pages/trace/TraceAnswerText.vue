<script setup lang="ts">
import { computed, ref } from 'vue'
import { abbreviateDialogCode } from '../../components/feedback'
import { answerTextParts } from './trace-answer-format'

const props = defineProps<{ text: string; codeField?: boolean }>()
const parts = computed(() => answerTextParts(props.text, props.codeField))
const openIndex = ref<number>()
</script>

<template>
  <template v-for="(part, index) in parts" :key="index">
    <button v-if="part.code && abbreviateDialogCode(part.text) !== part.text" type="button"
      class="answer-code" :title="part.text" :aria-expanded="openIndex === index"
      :aria-label="`${openIndex === index ? 'Thu gọn mã' : 'Xem mã đầy đủ'} ${part.text}`"
      @click="openIndex = openIndex === index ? undefined : index">
      <bdi>{{ openIndex === index ? part.text : abbreviateDialogCode(part.text) }}</bdi>
    </button>
    <bdi v-else-if="part.code">{{ part.text }}</bdi>
    <template v-else>{{ part.text }}</template>
  </template>
</template>

<style scoped>
.answer-code {
  display: inline;
  min-block-size: 24px;
  max-inline-size: 100%;
  padding: 2px 0;
  border: 0;
  background: none;
  color: var(--app-primary-dark);
  font: inherit;
  text-align: inherit;
  text-decoration: underline dotted;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.answer-code:focus-visible { outline: 2px solid var(--app-primary-dark); outline-offset: 2px; }
</style>
