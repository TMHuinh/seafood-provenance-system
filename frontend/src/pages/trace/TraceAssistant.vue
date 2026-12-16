<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { api, ApiError } from '../../api/client'
import { abbreviateDialogCode, notify } from '../../components/feedback'
import IntegrityStatus from '../../components/IntegrityStatus.vue'
import type { unavailableQrLabels } from '../../types/trace'
import { traceSourceAnchor, type TraceReference } from './trace-sources'
import TraceIcon from './TraceIcon.vue'
import TraceAnswerText from './TraceAnswerText.vue'
import { answerBlocks, answerTextParts } from './trace-answer-format'

type UnavailableStatus = keyof typeof unavailableQrLabels
type Answer = {
  status: 'ACTIVE'
  outcome: 'ANSWERED' | 'PARTIAL_EVIDENCE' | 'INSUFFICIENT_EVIDENCE'
  answer?: string
  references: TraceReference[]
}

const props = defineProps<{ traceCode: string }>()
const emit = defineEmits<{
  unavailable: [status: UnavailableStatus]
  source: [reference: TraceReference]
  asking: []
  settled: []
}>()
const suggestions = [
  'Lô này được nuôi ở đâu?',
  'Thu hoạch ngày nào?',
  'Kết quả đối soát thu hoạch là gì?',
]
const question = ref('')
const submitted = ref('')
const loading = ref(false)
const answer = ref<Answer | null>(null)
const blocks = computed(() => answerBlocks(answer.value?.answer ?? ''))
const sources = computed(() => (answer.value?.references ?? []).map((source, index) => ({
  source, index, label: answerTextParts(source.label).map(part => part.code ? abbreviateDialogCode(part.text) : part.text).join(''),
})))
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
    notify('error', failure instanceof ApiError ? failure.message : 'Tạm thời chưa thể trả lời. Vui lòng thử lại.')
  } finally {
    if (mounted) {
      loading.value = false
      emit('settled')
    }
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
    <div v-else-if="answer" class="answer" role="status">
      <h3 class="submitted-question">{{ submitted }}</h3>
      <p v-if="answer.outcome === 'INSUFFICIENT_EVIDENCE'">
        {{ answer.answer || 'Chưa tìm được bằng chứng phù hợp trong hồ sơ công khai của mã QR này.' }}
      </p>
      <template v-else>
        <div v-if="blocks.length" class="answer-body">
          <template v-for="(block, index) in blocks" :key="index">
            <section v-if="block.kind === 'fields'" class="answer-group">
              <h4><TraceAnswerText :text="block.title" /></h4>
              <dl>
                <div v-for="row in block.rows" :key="row.label + row.value" class="answer-row">
                  <dt><TraceAnswerText :text="row.label" /></dt>
                  <dd>
                    <IntegrityStatus v-if="row.status" :status="row.status" />
                    <TraceAnswerText v-else :text="row.value" :code-field="row.label === 'Mã lô' || row.label === 'Mã chuyến'" />
                  </dd>
                </div>
              </dl>
            </section>
            <p v-else><TraceAnswerText :text="block.text" /></p>
          </template>
        </div>
        <div v-if="sources.length" class="answer-sources">
          <p>Nguồn tham chiếu</p>
          <ul class="sources" aria-label="Nguồn tham chiếu">
            <li v-for="{ source, index, label } in sources" :key="index">
              <p v-if="!answer.answer"><TraceAnswerText :text="source.text" /></p>
              <a :href="'#' + traceSourceAnchor(source)" :title="label !== source.label ? source.label : undefined"
                :aria-label="label !== source.label ? source.label : undefined" @click.prevent="emit('source', source)">
                {{ label }} <TraceIcon name="external" />
              </a>
            </li>
          </ul>
        </div>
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
  margin-bottom: 8px;
}
.submitted-question,
.answer p {
  white-space: pre-wrap;
}
.answer-body { display: grid; gap: 10px; }
.answer-group, .answer-sources { border-top: 1px solid var(--app-line); padding-top: 10px; }
.answer-group h4 { margin: 0 0 7px; color: var(--app-primary-dark); font: inherit; font-weight: 700; }
.answer-group dl { display: grid; gap: 5px; margin: 0; }
.answer-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 4px 12px; }
.answer-row dd { margin: 0; text-align: end; font-weight: 600; }
.answer-sources { margin-top: 10px; }
.answer-sources > p { color: var(--app-muted); font-size: 12px; }
.sources {
  flex-direction: column;
  gap: 0;
  margin-top: 2px;
}
.sources a {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  color: var(--app-primary-dark);
  text-decoration: underline;
}
.sources svg { flex: none; }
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
