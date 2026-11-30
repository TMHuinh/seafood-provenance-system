<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaAlert, VaButton, VaIcon } from 'vuestic-ui'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import PageHeader from '../../components/PageHeader.vue'
import FarmingDialog from '../../components/farming/FarmingDialog.vue'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { date, errorText, initials, organizationsPath, type PondGrant, type StaffActivation, type StaffDirectory, type StaffMembership } from './model'
import PondPermissionsEditor from './PondPermissionsEditor.vue'
import { staffSearch } from './staff-permissions'
import { useOrganizationData } from './useOrganizationData'

const props = defineProps<{ orgId: string; memberId?: string }>()
const route = useRoute()
const router = useRouter()
const organizations = useOrganizationsStore()
const workspace = computed(() => organizations.memberships.find(item => item.organizationId === props.orgId))
const path = computed(() => organizationsPath(props.orgId) + '/staff')
const { data, error, loading, load } = useOrganizationData(() => props.orgId, () => api.get<StaffDirectory>(path.value))

const search = ref('')
const status = ref('all')
const farmFilter = ref('')
const creating = ref(false)
const change = ref<{ kind: 'end'; member: StaffMembership } | { kind: 'cancel'; item: StaffActivation }>()
const busy = ref(false)
const feedback = ref('')
const actionError = ref('')
const createError = ref('')
const confirmationError = ref('')
const fullName = ref('')
const email = ref('')
const farmId = ref('')
let createAttempt: { fingerprint: string; key: string } | undefined

const statuses = {
  active: 'Đang làm việc',
  pending: 'Chờ xác nhận',
  ended: 'Đã nghỉ',
  retry: 'Cần gửi lại',
}
const farms = computed(() => workspace.value?.farms ?? [])
const farmNames = computed(() => new Map(farms.value.map(farm => [farm.id, farm.name])))
const staff = computed(() => data.value?.staff ?? [])
const activations = computed(() => data.value?.activations ?? [])
const statusOrder = { active: 0, retry: 1, pending: 2, ended: 3 } as const
const rows = computed(() => [
  ...staff.value.map(item => ({ kind: 'member' as const, item, status: item.active ? 'active' as const : 'ended' as const })),
  ...activations.value.map(item => ({ kind: 'activation' as const, item, status: item.status === 'DELIVERY_RETRY' ? 'retry' as const : 'pending' as const })),
].sort((left, right) => statusOrder[left.status] - statusOrder[right.status]))
const activeCount = computed(() => staff.value.filter(item => item.active).length)
const visibleRows = computed(() => {
  const query = staffSearch(search.value)
  return rows.value.filter(row =>
    (status.value === 'all' || status.value === row.status)
    && (!farmFilter.value || row.item.farmId === farmFilter.value)
    && (!query || staffSearch(`${row.item.fullName} ${row.item.email ?? ''} ${farmNames.value.get(row.item.farmId ?? '') ?? ''}`).includes(query)),
  )
})

const member = computed(() => staff.value.find(item => item.id === props.memberId))
const pondOptions = computed(() => workspace.value?.ponds.filter(pond => pond.farmId === member.value?.farmId) ?? [])
const openPond = computed(() => typeof route.query.pond === 'string' ? route.query.pond : '')
const targetPond = computed(() => workspace.value?.ponds.find(pond => pond.pondId === openPond.value))
const grants = ref<PondGrant[]>([])
const dirty = computed(() => JSON.stringify(grants.value) !== JSON.stringify(member.value?.grants ?? []))

function resetGrants() {
  grants.value = member.value?.grants.map(grant => ({ ...grant, actions: [...grant.actions] })) ?? []
}

watch(member, resetGrants, { immediate: true })
watch(() => route.query.farm, (farm) => { farmFilter.value = typeof farm === 'string' ? farm : '' }, { immediate: true })
watch(() => route.fullPath, () => { feedback.value = ''; actionError.value = '' })

function beginCreate() {
  fullName.value = ''
  email.value = ''
  farmId.value = farmFilter.value || (farms.value.length === 1 ? farms.value[0]?.id ?? '' : '')
  createAttempt = undefined
  createError.value = ''
  creating.value = true
}

async function create() {
  if (busy.value) return
  const payload = { fullName: fullName.value.trim(), email: email.value.trim().toLowerCase(), farmId: farmId.value }
  if (!payload.fullName || !payload.email || !payload.farmId) {
    createError.value = 'Hãy nhập họ tên, email và chọn cơ sở.'
    return
  }
  const fingerprint = JSON.stringify(payload)
  if (createAttempt?.fingerprint !== fingerprint) createAttempt = { fingerprint, key: crypto.randomUUID() }
  busy.value = true
  createError.value = ''
  try {
    const activation = await api.post<StaffActivation>(path.value, payload, true, { 'Idempotency-Key': createAttempt.key })
    creating.value = false
    feedback.value = activation.status === 'DELIVERY_RETRY'
      ? 'Đã lưu yêu cầu. Bạn có thể gửi lại email xác nhận.'
      : 'Đã thêm nhân viên và gửi email xác nhận.'
    search.value = ''
    status.value = 'all'
    farmFilter.value = payload.farmId
    await load()
  } catch (cause) {
    createError.value = errorText(cause)
  } finally {
    busy.value = false
  }
}

async function saveGrants() {
  if (!member.value?.active || !dirty.value || busy.value) return
  busy.value = true
  feedback.value = actionError.value = ''
  try {
    await api.put(`${path.value}/${member.value.id}/ponds`, { grants: grants.value })
    await load()
    feedback.value = 'Đã cập nhật quyền theo ao.'
  } catch (cause) {
    actionError.value = errorText(cause)
  } finally {
    busy.value = false
  }
}

function beginChange(value: NonNullable<typeof change.value>) {
  confirmationError.value = feedback.value = ''
  change.value = value
}

async function confirmChange() {
  if (!change.value || busy.value) return
  busy.value = true
  confirmationError.value = ''
  try {
    if (change.value.kind === 'end') {
      await api.patch(`${path.value}/${change.value.member.id}`, { active: false })
      feedback.value = 'Đã kết thúc việc làm và thu hồi toàn bộ quyền ao.'
    } else {
      await api.delete(`${path.value}/activations/${change.value.item.id}`)
      feedback.value = 'Đã hủy yêu cầu xác nhận.'
    }
    change.value = undefined
    await load()
  } catch (cause) {
    confirmationError.value = errorText(cause)
  } finally {
    busy.value = false
  }
}

async function resend(item: StaffActivation) {
  if (busy.value) return
  busy.value = true
  feedback.value = actionError.value = ''
  try {
    const activation = await api.post<StaffActivation>(`${path.value}/activations/${item.id}/resend`)
    if (activation.status === 'DELIVERY_RETRY') actionError.value = 'Chưa gửi được email. Vui lòng thử lại.'
    else feedback.value = 'Đã gửi liên kết xác nhận mới.'
    await load()
  } catch (cause) {
    actionError.value = errorText(cause)
  } finally {
    busy.value = false
  }
}

function openMember(id: string) {
  void router.push({ name: 'org-staff-detail', params: { orgId: props.orgId, memberId: id }, query: route.query })
}
</script>

<template>
  <section class="org-page staff-page">
    <RouterLink v-if="memberId" :to="{ name: 'org-staff', params: { orgId }, query: route.query }" class="staff-back">
      <VaIcon name="arrow_back" size="18px" aria-hidden="true" /> Danh sách nhân viên
    </RouterLink>
    <PageHeader :title="memberId ? member?.fullName || 'Chi tiết nhân viên' : 'Nhân viên'"
      :context="workspace?.organizationName"
      :description="memberId ? undefined : 'Theo dõi việc làm và cấp quyền trên từng ao.'">
      <template v-if="!memberId || member?.active" #actions>
        <VaButton v-if="!memberId" icon="person_add" :disabled="!farms.length || busy" @click="beginCreate">Thêm nhân viên</VaButton>
        <VaButton v-else-if="member?.active" preset="secondary" color="danger" :disabled="busy"
          @click="beginChange({ kind: 'end', member })">Kết thúc việc làm</VaButton>
      </template>
    </PageHeader>

    <VaAlert v-if="feedback" color="success" role="status">{{ feedback }}</VaAlert>
    <VaAlert v-if="actionError" color="danger" role="alert">
      {{ actionError }}
      <template v-if="memberId && dirty"> Bản nháp vẫn được giữ. Nếu dữ liệu đã thay đổi, tải lại sẽ bỏ bản nháp hiện tại.
        <VaButton preset="secondary" :disabled="busy" @click="load">Tải lại dữ liệu</VaButton>
      </template>
    </VaAlert>
    <LoadingState v-if="loading" />
    <VaAlert v-else-if="error" color="danger" role="alert">
      {{ error }} <VaButton preset="secondary" @click="load">Thử lại</VaButton>
    </VaAlert>

    <template v-else-if="memberId">
      <EmptyState v-if="!member" title="Không tìm thấy nhân viên" />
      <template v-else>
        <div class="org-panel staff-detail">
          <span class="staff-avatar" aria-hidden="true">{{ initials(member.fullName) }}</span>
          <div><span class="org-muted">Email</span><p>{{ member.email || '—' }}</p></div>
          <div class="staff-detail-meta">
            <span class="staff-status" :data-state="member.active ? 'active' : 'ended'">{{ member.active ? statuses.active : statuses.ended }}</span>
            <strong>{{ member.farmId ? farmNames.get(member.farmId) || 'Cơ sở đã lưu trữ' : '—' }}</strong>
            <span class="org-muted">Từ {{ date(member.startsAt) }}<template v-if="member.endsAt"> đến {{ date(member.endsAt) }}</template></span>
          </div>
        </div>
        <section class="org-panel org-stack">
          <h2>Quyền theo ao</h2>
          <p class="org-muted">Mở từng ao và chọn quyền xem trước khi cấp quyền thao tác.</p>
          <PondPermissionsEditor v-model:grants="grants" :ponds="pondOptions" :disabled="busy || !member.active" :open-pond="openPond" />
          <div v-if="pondOptions.length && member.active" class="org-actions">
            <VaButton :loading="busy" :disabled="busy || !dirty" @click="saveGrants">Lưu quyền</VaButton>
            <VaButton preset="secondary" :disabled="busy || !dirty" @click="resetGrants">Hoàn tác</VaButton>
          </div>
        </section>
      </template>
    </template>

    <template v-else>
      <VaAlert v-if="!farms.length" color="info" role="status">
        Tạo cơ sở nuôi trước khi thêm nhân viên.
        <RouterLink :to="{ name: 'farms' }">Đến cơ sở nuôi</RouterLink>
      </VaAlert>
      <section class="org-panel staff-directory" aria-labelledby="staff-directory-title">
        <header class="staff-directory-heading">
          <h2 id="staff-directory-title">Danh sách</h2>
          <p class="org-muted">{{ activeCount }} đang làm việc<span v-if="activations.length"> · {{ activations.length }} yêu cầu xác nhận</span></p>
        </header>
        <div class="staff-status-tabs" role="group" aria-label="Lọc theo trạng thái nhân viên">
          <VaButton preset="plain" :aria-pressed="status === 'all'" @click="status = 'all'">Tất cả</VaButton>
          <VaButton v-for="(label, value) in statuses" :key="value" preset="plain"
            :aria-pressed="status === value" @click="status = value">{{ label }}</VaButton>
        </div>
        <div class="staff-filters">
          <label class="org-select">Tìm nhân viên
            <input v-model="search" type="search" placeholder="Tên, email hoặc cơ sở" />
          </label>
          <label class="org-select">Cơ sở
            <select v-model="farmFilter">
              <option value="">Mọi cơ sở</option>
              <option v-for="farm in farms" :key="farm.id" :value="farm.id">{{ farm.name }}</option>
            </select>
          </label>
        </div>
        <p v-if="targetPond" class="staff-pond-filter">
          Chọn nhân viên để xem hoặc cấp quyền tại {{ targetPond.name }}.
          <RouterLink :to="{ name: 'org-staff', params: { orgId }, query: { ...route.query, pond: undefined } }">Bỏ chọn ao</RouterLink>
        </p>
        <EmptyState v-if="!visibleRows.length" :title="rows.length ? 'Không tìm thấy kết quả' : 'Chưa có nhân viên'"
          :description="rows.length ? 'Thử thay đổi từ khóa hoặc bộ lọc.' : undefined" />
        <ul v-else class="org-list staff-rows">
          <li v-for="row in visibleRows" :key="row.kind + ':' + row.item.id" class="staff-row">
            <div class="staff-identity">
              <span class="staff-avatar" aria-hidden="true">{{ initials(row.item.fullName) }}</span>
              <div>
                <strong>{{ row.item.fullName }}</strong>
                <p v-if="row.item.email" class="org-muted">{{ row.item.email }}</p>
              </div>
            </div>
            <div class="staff-relations">
              <strong>{{ row.item.farmId ? farmNames.get(row.item.farmId) || 'Cơ sở đã lưu trữ' : '—' }}</strong>
              <p v-if="row.kind === 'member' && row.item.active" class="org-muted">{{ row.item.grants.length }} ao được giao</p>
              <p v-if="row.kind === 'member' && row.item.endsAt" class="org-muted">Kết thúc {{ date(row.item.endsAt) }}</p>
              <p v-if="row.kind === 'activation' && row.item.expiresAt" class="org-muted">Hạn xác nhận {{ date(row.item.expiresAt) }}</p>
            </div>
            <span class="staff-status" :data-state="row.status">{{ statuses[row.status] }}</span>
            <div class="staff-row-actions">
              <VaButton v-if="row.kind === 'member'" :icon="row.item.active ? 'tune' : 'visibility'" preset="secondary"
                :disabled="busy" @click="openMember(row.item.id)">{{ row.item.active ? 'Quyền theo ao' : 'Chi tiết' }}</VaButton>
              <template v-else>
                <VaButton preset="secondary" :disabled="busy" @click="resend(row.item)">Gửi lại</VaButton>
                <VaButton preset="secondary" :disabled="busy" @click="beginChange({ kind: 'cancel', item: row.item })">Hủy</VaButton>
              </template>
            </div>
          </li>
        </ul>
      </section>
    </template>

    <FarmingDialog v-model="creating" title="Thêm nhân viên" variant="form" :busy="busy">
      <form class="staff-modal" @submit.prevent="create">
        <VaAlert v-if="createError" color="danger" role="alert">{{ createError }}</VaAlert>
        <label class="org-select">Họ và tên
          <input v-model="fullName" required maxlength="255" autocomplete="off" />
        </label>
        <label class="org-select">Email nhân viên
          <input v-model="email" type="email" required maxlength="255" autocomplete="off" />
        </label>
        <label class="org-select">Cơ sở làm việc
          <select v-model="farmId" required>
            <option value="" disabled>Chọn một cơ sở</option>
            <option v-for="farm in farms" :key="farm.id" :value="farm.id">{{ farm.name }}</option>
          </select>
        </label>
        <p class="org-muted">Nhân viên nhận email để xác nhận nơi làm việc. Sau đó bạn có thể cấp quyền theo ao.</p>
        <div class="org-actions">
          <VaButton type="button" preset="secondary" :disabled="busy" @click="creating = false">Hủy</VaButton>
          <VaButton type="submit" :loading="busy" :disabled="busy">Thêm và gửi email</VaButton>
        </div>
      </form>
    </FarmingDialog>
    <FarmingDialog :model-value="Boolean(change)" :title="change?.kind === 'end' ? 'Kết thúc việc làm' : 'Hủy yêu cầu xác nhận'"
      :busy="busy" @update:model-value="value => { if (!value) change = undefined }">
      <div class="staff-modal">
        <VaAlert v-if="confirmationError" color="danger" role="alert">{{ confirmationError }}</VaAlert>
        <p v-if="change?.kind === 'end'">
          <strong>{{ change.member.fullName }}</strong> sẽ mất toàn bộ quyền truy cập các ao của đơn vị ngay khi xác nhận.
        </p>
        <p v-else-if="change?.kind === 'cancel'">Liên kết đã gửi tới <strong>{{ change.item.email }}</strong> sẽ hết hiệu lực.</p>
      </div>
      <template #actions>
        <VaButton preset="secondary" :disabled="busy" autofocus @click="change = undefined">Quay lại</VaButton>
        <VaButton color="danger" :loading="busy" :disabled="busy" @click="confirmChange">
          {{ change?.kind === 'end' ? 'Xác nhận kết thúc' : 'Xác nhận hủy' }}
        </VaButton>
      </template>
    </FarmingDialog>
  </section>
</template>

<style scoped>
.staff-page .staff-directory { padding: 0; overflow: hidden; }
.staff-directory-heading, .staff-filters { padding: clamp(.9rem, 3vw, 1.4rem); }
.staff-directory-heading { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: .25rem 1rem; }
.staff-directory-heading :is(h2, p) { margin: 0; }
.staff-pond-filter { padding: 0 clamp(.9rem, 3vw, 1.4rem); }
.staff-filters {
  display: grid;
  grid-template-columns: minmax(150px, 1.5fr) repeat(2, minmax(124px, 1fr));
  gap: .75rem;
  border-block: 1px solid var(--app-line);
  background: color-mix(in srgb, var(--app-primary) 4%, var(--app-surface));
}
.staff-rows { gap: 0 !important; }
.staff-row {
  display: grid;
  grid-template-columns: minmax(170px, 1.2fr) minmax(110px, 1fr) auto minmax(112px, auto);
  align-items: center;
  gap: .7rem 1rem;
  padding: .85rem clamp(.9rem, 3vw, 1.4rem);
}
.staff-row + .staff-row { border-top: 1px solid var(--app-line); }
.staff-row-actions { display: flex; gap: .5rem; flex-wrap: wrap; justify-content: end; }
.staff-identity { display: flex; align-items: center; gap: .7rem; min-width: 0; }
.staff-identity p, .staff-relations p { font-size: .875rem; margin: .16rem 0 0; }
.staff-avatar {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  font-weight: 700;
  background: #e1f2ef;
  color: #1c5952;
}
.staff-status {
  justify-self: start;
  align-self: start;
  padding: .3rem .65rem;
  border-radius: 99px;
  white-space: nowrap;
  font-size: .82rem;
  font-weight: 650;
  background: #edf0f2;
  color: #405265;
}
.staff-status[data-state=active] { background: #e2f3eb; color: #185d44; }
.staff-status[data-state=pending] { background: #fff1d3; color: #74490e; }
.staff-status[data-state=retry] { background: #fae9e6; color: #8b3930; }
.staff-row > .staff-status { align-self: center; }
.staff-modal { display: grid; width: min(100%, 460px); gap: 1rem; }
.staff-modal p { margin: 0; }
.staff-page :deep(.va-button), .staff-modal :deep(.va-button) { min-height: 44px; }
.staff-detail { display: flex; flex-wrap: wrap; align-items: center; gap: .8rem 1rem; }
.staff-detail-meta { display: grid; gap: .35rem; flex: 1; align-content: start; justify-items: start; }
.staff-detail p { margin: .2rem 0 0; }
.staff-back { gap: .45rem; }
@media (max-width: 900px) {
  .staff-row { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) auto; }
  .staff-row-actions { grid-column: 2 / -1; }
}
@media (max-width: 560px) {
  .staff-filters { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .staff-filters > :first-child { grid-column: 1 / -1; }
  .staff-row { grid-template-columns: minmax(0, 1fr) auto; }
  .staff-identity { grid-column: 1 / -1; }
  .staff-row-actions { grid-column: 1 / -1; justify-content: start; }
  .staff-detail-meta { flex-basis: 100%; }
}
.staff-status-tabs { display: flex; flex-wrap: wrap; gap: 4px 8px; padding-bottom: 10px; border-bottom: 1px solid var(--app-line); }
.staff-status-tabs :deep(.va-button) { min-height: var(--app-control-height); font-weight: 600; }
.staff-status-tabs :deep(.va-button[aria-pressed="true"]) { color: var(--app-primary-dark); background: var(--app-primary-soft); border-radius: var(--app-control-radius); }
</style>
