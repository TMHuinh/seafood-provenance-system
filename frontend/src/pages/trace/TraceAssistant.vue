<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { VaAlert } from 'vuestic-ui'
import { api, ApiError } from '../../api/client'
import type { unavailableQrLabels } from '../../types/trace'
import type { TraceReference } from './trace-sources'
import TraceIcon from './TraceIcon.vue'

type UnavailableStatus = keyof typeof unavailableQrLabels
type Answer = {
  status: 'ACTIVE'
  outcome: 'ANSWERED' | 'PARTIAL_EVIDENCE' | 'INSUFFICIENT_EVIDENCE'
  answer?: string
  references: TraceReference[]
}

const props = defineProps<{ traceCode: string; sourceError?: string }>()
const emit = defineEmits<{
  unavailable: [status: UnavailableStatus]
  source: [reference: TraceReference]
  asking: []
}>()
const suggestions = [
  'Lô này được nuôi ở đâu?',
  'Thu hoạch ngày nào?',
  'Kết quả đối soát thu hoạch là gì?',
]
const question = ref('')
const submitted = ref('')
const loading = ref(false)
const error = ref('')
const answer = ref<Answer | null>(null)
let mounted = true
onBeforeUnmount(() => {
  mounted = false
})

async function ask(text: string) {
  if (loading.value || !text.trim() || text.length > 400) return
  emit('asking')
  question.value = text
  submitted.value = text
  loading.value = true
  error.value = ''
  answer.value = null
  try {
    const code = encodeURIComponent(props.traceCode)
    const result = await api.post<Answer | { status: UnavailableStatus }>(
      `/public/trace/${code}/questions`,
      { question: text },
      false,
    )
    if (!mounted) return
    if (result.status === 'ACTIVE') answer.value = result
    else emit('unavailable', result.status)
  } catch (failure) {
    if (!mounted) return
    error.value =
      failure instanceof ApiError ? failure.message : 'Tạm thời chưa thể trả lời. Vui lòng thử lại.'
  } finally {
    if (mounted) loading.value = false
  }
}
</script>

<template>
  <section class="trace-assistant" aria-labelledby="trace-assistant-title">
    <header class="assistant-header">
      <span class="assistant-icon"><TraceIcon name="spark" /></span>
      <div>
        <span class="assistant-label">Trợ lý truy xuất</span>
        <h2 id="trace-assistant-title">Hỏi AI về sản phẩm</h2>
      </div>
    </header>
    <p>Hiểu rõ hơn về sản phẩm bằng dữ liệu công khai của mã QR này.</p>
    <ul class="suggestions" aria-label="Câu hỏi gợi ý">
      <li v-for="suggestion in suggestions" :key="suggestion">
        <button type="button" :disabled="loading" @click="ask(suggestion)">
          {{ suggestion }} <TraceIcon name="external" />
        </button>
      </li>
    </ul>
    <form @submit.prevent="ask(question)">
      <label for="trace-question">Câu hỏi của bạn</label>
      <div class="question-row">
        <input
          id="trace-question"
          v-model="question"
          type="text"
          maxlength="400"
          enterkeyhint="send"
          :disabled="loading"
          placeholder="Nhập câu hỏi…"
        />
        <button type="submit" aria-label="Gửi câu hỏi" :disabled="loading || !question.trim()">
          <TraceIcon name="external" />
        </button>
      </div>
    </form>
    <p v-if="loading" role="status">Đang tìm thông tin trong hồ sơ…</p>
    <va-alert v-else-if="error" color="danger" outline role="alert">{{ error }}</va-alert>
    <div v-else-if="answer" class="answer" role="status">
      <h3 class="submitted-question">{{ submitted }}</h3>
      <p v-if="answer.outcome === 'INSUFFICIENT_EVIDENCE'">
        Hồ sơ công khai của mã QR này chưa đủ thông tin để trả lời câu hỏi.
      </p>
      <template v-else>
        <p v-if="answer.answer">{{ answer.answer }}</p>
        <ul class="sources" aria-label="Thông tin và nguồn trong hồ sơ">
          <li v-for="(source, index) in answer.references" :key="index">
            <p v-if="!answer.answer">{{ source.text }}</p>
            <a :href="'#' + source.section" @click.prevent="emit('source', source)"
              >{{ source.label }} <TraceIcon name="external"
            /></a>
          </li>
        </ul>
        <p v-if="sourceError" role="alert">{{ sourceError }}</p>
      </template>
    </div>
    <p class="disclaimer">Câu trả lời tham khảo. Xem nguồn trong hồ sơ để kiểm tra.</p>
  </section>
</template>

<style scoped>
.trace-assistant {
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 17px;
  border: 1px solid var(--app-line);
  border-radius: 14px;
  background: var(--app-primary-soft);
  color: var(--app-ink);
  font-size: 13px;
}
.assistant-header {
  display: flex;
  align-items: center;
  gap: 12px;
}
.assistant-icon {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  color: var(--app-surface);
  background: var(--app-primary);
  flex: none;
}
.assistant-label {
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 1.2px;
  text-transform: uppercase;
  color: var(--app-muted);
}
.assistant-header h2 {
  margin: 1px 0 0;
  font-family: inherit;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: -0.4px;
}
.trace-assistant p,
.trace-assistant h3 {
  margin: 0;
}
.trace-assistant > p {
  color: var(--app-muted);
  line-height: 1.55;
}
.disclaimer {
  font-size: 11px;
}
.suggestions,
.sources {
  display: flex;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.suggestions {
  flex-direction: column;
  gap: 6px;
}
.suggestions button {
  min-height: 44px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--app-line);
  border-radius: 8px;
  background: var(--app-surface);
  color: var(--app-primary-dark);
  cursor: pointer;
  text-align: start;
}
.suggestions button:hover:not(:disabled) {
  background: var(--app-canvas);
}
.suggestions svg,
.sources svg {
  width: 15px;
  height: 15px;
}
.suggestions button:disabled {
  opacity: 0.65;
  cursor: default;
}
form label {
  display: block;
  margin-bottom: 4px;
  font-weight: 700;
  font-size: 12px;
}
.question-row {
  display: flex;
  gap: 6px;
}
.question-row input {
  flex: 1;
  width: 0;
  min-width: 0;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--app-control-line);
  border-radius: 8px;
  background: var(--app-surface);
  color: inherit;
  font-size: 16px;
}
.question-row button {
  display: grid;
  place-items: center;
  width: 44px;
  min-height: 44px;
  border: 0;
  border-radius: 8px;
  background: var(--app-primary);
  color: var(--app-surface);
  cursor: pointer;
}
.question-row button:disabled {
  opacity: 0.65;
  cursor: default;
}
.question-row button:hover:not(:disabled) {
  background: var(--app-primary-dark);
}
.answer {
  border: 1px solid var(--app-line);
  border-radius: 8px;
  padding: 10px;
  background: var(--app-surface);
  overflow-wrap: anywhere;
}
.answer h3 {
  font-size: 14px;
  margin-bottom: 5px;
}
.submitted-question {
  white-space: pre-wrap;
}
.sources {
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}
.sources a {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  color: var(--app-primary-dark);
  text-decoration: underline;
}
:is(a, button, input):focus-visible {
  outline: 2px solid var(--app-primary-dark);
  outline-offset: 2px;
}
@media (max-width: 800px) {
  .assistant-label {
    display: none;
  }
}
</style>
