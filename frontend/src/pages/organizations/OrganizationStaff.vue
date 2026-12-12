<script setup lang="ts">
import { notify } from '../../components/feedback'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaAlert, VaButton, VaIcon } from 'vuestic-ui'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import FarmerMetrics from '../../components/farming/FarmerMetrics.vue'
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
const actionError = ref('')
const createError = ref('')
const changeError = ref('')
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
const statusCounts = computed(() => {
  const counts = { active: 0, pending: 0, ended: 0, retry: 0 }
  for (const row of rows.value) counts[row.status]++
  return counts
})
const metrics = computed(() => [
  { label: 'Hồ sơ nhân viên', value: staff.value.length, icon: 'groups', tone: 'blue' },
  { label: statuses.active, value: statusCounts.value.active, icon: 'work', tone: 'green' },
  { label: statuses.pending, value: statusCounts.value.pending, icon: 'schedule', tone: 'amber' },
  { label: statuses.retry, value: statusCounts.value.retry, icon: 'forward_to_inbox' },
])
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
watch(() => route.fullPath, () => { actionError.value = '' })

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
    if (activation.status === 'DELIVERY_RETRY') notify('warning', 'Đã lưu yêu cầu. Bạn có thể gửi lại email xác nhận.')
    else notify('success', 'Đã thêm nhân viên và gửi email xác nhận.')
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
  actionError.value = ''
  try {
    await api.put(`${path.value}/${member.value.id}/ponds`, { grants: grants.value })
    await load()
    notify('success', 'Đã cập nhật quyền theo ao.')
  } catch (cause) {
    if (dirty.value) actionError.value = errorText(cause)
    else notify('error', errorText(cause))
  } finally {
    busy.value = false
  }
}

function beginChange(value: NonNullable<typeof change.value>) {
  changeError.value = ''
  change.value = value
}

async function confirmChange() {
  if (!change.value || busy.value) return
  busy.value = true
  changeError.value = ''
  try {
    if (change.value.kind === 'end') {
      await api.patch(`${path.value}/${change.value.member.id}`, { active: false })
      notify('success', 'Đã kết thúc việc làm và thu hồi toàn bộ quyền ao.')
    } else {
      await api.delete(`${path.value}/activations/${change.value.item.id}`)
      notify('success', 'Đã hủy yêu cầu xác nhận.')
    }
    change.value = undefined
    await load()
  } catch (cause) {
    changeError.value = errorText(cause)
  } finally {
    busy.value = false
  }
}

async function resend(item: StaffActivation) {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    const activation = await api.post<StaffActivation>(`${path.value}/activations/${item.id}/resend`)
    if (activation.status === 'DELIVERY_RETRY') notify('warning', 'Chưa gửi được email. Vui lòng thử lại.')
    else notify('success', 'Đã gửi liên kết xác nhận mới.')
    await load()
  } catch (cause) {
    notify('error', errorText(cause))
  } finally {
    busy.value = false
  }
}

function openMember(id: string) {
  void router.push({ name: 'org-staff-detail', params: { orgId: props.orgId, memberId: id }, query: route.query })
}

function closeRowMenu(event: Event) {
  const menu = (event.currentTarget as HTMLElement).closest('details')
  if (!menu) return
  menu.open = false
  menu.querySelector('summary')?.focus()
}
</script>

<template>
  <section class="org-page staff-page">
    <RouterLink v-if="memberId" :to="{ name: 'org-staff', params: { orgId }, query: route.query }" class="staff-back">
      <VaIcon name="arrow_back" size="18px" aria-hidden="true" /> Danh sách nhân viên
    </RouterLink>
    <FarmerHero :title="memberId ? member?.fullName || 'Chi tiết nhân viên' : 'Quản lý nhân viên'"
      :context="workspace?.organizationName"
      :description="memberId ? 'Cơ sở làm việc và quyền truy cập theo ao.' : 'Quản lý lời mời, nơi làm việc và quyền truy cập theo ao.'">
      <template v-if="!memberId" #actions>
        <VaButton color="#d8f8ec" text-color="#084a45" icon="person_add" :disabled="!farms.length || busy" aria-haspopup="dialog" @click="beginCreate">Thêm nhân viên</VaButton>
      </template>
    </FarmerHero>

    <VaAlert v-if="actionError && dirty" color="danger" role="alert">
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
        <div class="production-panel staff-detail">
          <span class="staff-avatar" aria-hidden="true">{{ initials(member.fullName) }}</span>
          <div class="staff-detail-identity"><span class="staff-role">Nhân viên</span><p>{{ member.email || '—' }}</p></div>
          <div class="staff-detail-meta">
            <span class="staff-status" :data-state="member.active ? 'active' : 'ended'">{{ member.active ? statuses.active : statuses.ended }}</span>
            <strong>{{ member.farmId ? farmNames.get(member.farmId) || 'Cơ sở đã lưu trữ' : '—' }}</strong>
            <span class="org-muted">Từ {{ date(member.startsAt) }}<template v-if="member.endsAt"> đến {{ date(member.endsAt) }}</template></span>
          </div>
          <VaButton v-if="member.active" preset="secondary" color="danger" :disabled="busy" aria-haspopup="dialog"
            @click="beginChange({ kind: 'end', member })">Kết thúc việc làm</VaButton>
        </div>
        <section class="production-panel org-stack staff-grants">
          <h2><VaIcon name="tune" aria-hidden="true" /> Quyền theo ao</h2>
          <p class="org-muted">Mở từng ao và chọn quyền xem trước khi cấp quyền thao tác.</p>
          <PondPermissionsEditor v-model:grants="grants" :ponds="pondOptions" :disabled="busy || !member.active" :open-pond="openPond" />
          <div v-if="pondOptions.length && member.active" class="org-actions">
            <VaButton preset="secondary" :disabled="busy || !dirty" @click="resetGrants">Hoàn tác</VaButton>
            <VaButton icon="check" :loading="busy" :disabled="busy || !dirty" @click="saveGrants">Lưu quyền</VaButton>
          </div>
        </section>
      </template>
    </template>

    <template v-else>
      <FarmerMetrics :metrics="metrics" aria-label="Tóm tắt nhân sự" />
      <VaAlert v-if="!farms.length" color="info" role="status">
        Tạo cơ sở nuôi trước khi thêm nhân viên.
        <RouterLink :to="{ name: 'farms' }">Đến cơ sở nuôi</RouterLink>
      </VaAlert>
      <div class="production-tabs staff-status-tabs" role="group" aria-label="Lọc theo trạng thái nhân viên">
        <button type="button" :aria-pressed="status === 'all'" @click="status = 'all'">Tất cả ({{ rows.length }})</button>
        <button v-for="(label, value) in statuses" :key="value" type="button"
          :aria-pressed="status === value" @click="status = value">{{ label }} ({{ statusCounts[value] }})</button>
      </div>
      <div class="production-panel staff-filters">
        <label class="org-select">Tìm nhân viên
          <span class="staff-search"><VaIcon name="search" aria-hidden="true" /> <input v-model="search" type="search" placeholder="Tên, email hoặc cơ sở" /></span>
        </label>
        <label class="org-select">Cơ sở làm việc
          <select v-model="farmFilter">
            <option value="">Mọi cơ sở</option>
            <option v-for="farm in farms" :key="farm.id" :value="farm.id">{{ farm.name }}</option>
          </select>
        </label>
      </div>
      <section class="staff-directory" aria-labelledby="staff-directory-title">
        <header class="staff-directory-heading">
          <h2 id="staff-directory-title">Danh sách nhân sự</h2>
          <p class="org-muted" role="status">{{ visibleRows.length.toLocaleString('vi-VN') }} kết quả</p>
        </header>
        <p v-if="targetPond" class="staff-pond-filter">
          Chọn nhân viên để xem hoặc cấp quyền tại {{ targetPond.name }}.
          <RouterLink :to="{ name: 'org-staff', params: { orgId }, query: { ...route.query, pond: undefined } }">Bỏ chọn ao</RouterLink>
        </p>
        <EmptyState v-if="!visibleRows.length" :title="rows.length ? 'Không tìm thấy kết quả' : 'Chưa có nhân viên'"
          :description="rows.length ? 'Thử thay đổi từ khóa hoặc bộ lọc.' : undefined" />
        <div v-else class="staff-list">
          <div class="staff-row staff-list-head" aria-hidden="true"><span>Nhân viên</span><span>Liên hệ</span><span>Phạm vi làm việc</span><span>Trạng thái</span><span>Thao tác</span></div>
          <ul class="org-list staff-rows" aria-label="Kết quả tìm nhân viên">
          <li v-for="row in visibleRows" :key="row.kind + ':' + row.item.id" class="staff-row">
            <div class="staff-identity">
              <span class="staff-avatar" aria-hidden="true">{{ initials(row.item.fullName) }}</span>
              <div>
                <strong>{{ row.item.fullName }}</strong>
                <span class="staff-role">Nhân viên</span>
              </div>
            </div>
            <div class="staff-contact"><VaIcon name="mail_outline" aria-hidden="true" /> <span>{{ row.item.email || '—' }}</span></div>
            <div class="staff-relations">
              <strong><VaIcon name="domain" aria-hidden="true" /> {{ row.item.farmId ? farmNames.get(row.item.farmId) || 'Cơ sở đã lưu trữ' : '—' }}</strong>
              <p v-if="row.kind === 'member' && row.item.active" class="staff-scope">{{ row.item.grants.length }} ao được giao</p>
              <p v-if="row.kind === 'member' && row.item.endsAt" class="org-muted">Kết thúc {{ date(row.item.endsAt) }}</p>
              <p v-if="row.kind === 'activation' && row.item.expiresAt" class="org-muted">Hạn xác nhận {{ date(row.item.expiresAt) }}</p>
            </div>
            <div class="staff-row-status"><span class="staff-status" :data-state="row.status">{{ statuses[row.status] }}</span></div>
            <div class="staff-row-actions">
              <VaButton v-if="row.kind === 'member'" :icon="row.item.active ? 'tune' : 'visibility'" preset="secondary"
                :disabled="busy" @click="openMember(row.item.id)">{{ row.item.active ? 'Quyền theo ao' : 'Chi tiết' }}</VaButton>
              <details v-else class="farmer-record-menu staff-menu" name="staff-invitation-actions" @keydown.esc.stop="closeRowMenu">
                <summary :aria-label="`Thao tác với yêu cầu của ${row.item.fullName}`"><VaIcon name="more_horiz" aria-hidden="true" /></summary>
                <div class="farmer-menu-items">
                  <button type="button" :disabled="busy" @click="closeRowMenu($event); resend(row.item)">Gửi lại email</button>
                  <button type="button" class="is-danger" :disabled="busy" @click="closeRowMenu($event); beginChange({ kind: 'cancel', item: row.item })">Hủy yêu cầu</button>
                </div>
              </details>
            </div>
          </li>
          </ul>
        </div>
      </section>
    </template>

    <FarmingDialog v-model="creating" title="Thêm nhân viên" class="staff-dialog" variant="form" :busy="busy">
      <template #heading="{ titleId }">
        <header class="staff-dialog-heading"><span class="production-icon"><VaIcon name="person_add" aria-hidden="true" /></span>
          <div><h2 :id="titleId">Thêm nhân viên</h2><p>Gửi email mời xác nhận nơi làm việc.</p></div>
        </header>
      </template>
      <form class="staff-modal" @submit.prevent="create">
        <VaAlert v-if="createError" color="danger" role="alert">{{ createError }}</VaAlert>
        <fieldset class="staff-create-fields" :disabled="busy" aria-label="Thông tin tài khoản nhân viên">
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
        </fieldset>
        <p class="staff-invite-note"><VaIcon name="info_outline" aria-hidden="true" /> Bạn có thể cấp quyền theo ao sau khi nhân viên xác nhận nơi làm việc.</p>
        <div class="org-actions">
          <VaButton type="button" preset="secondary" :disabled="busy" @click="creating = false">Hủy</VaButton>
          <VaButton type="submit" :loading="busy" :disabled="busy">Thêm và gửi email</VaButton>
        </div>
      </form>
    </FarmingDialog>
    <FarmingDialog :model-value="Boolean(change)" class="staff-dialog staff-confirm" :title="change?.kind === 'end' ? 'Kết thúc việc làm' : 'Hủy yêu cầu xác nhận'"
      :busy="busy" @update:model-value="value => { if (!value) change = undefined }">
      <div class="staff-modal">
        <VaAlert v-if="changeError" color="danger" role="alert">{{ changeError }}</VaAlert>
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
.staff-directory-heading { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; margin-bottom: 8px; }
.staff-directory-heading :is(h2, p) { margin: 0; }
.staff-directory-heading h2 { font-size: 17px; }
.staff-pond-filter { padding: 8px 12px; border-radius: 8px; background: var(--app-primary-soft); color: var(--app-primary-dark); }
.staff-filters { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 12px; padding: 12px 14px; }
.staff-filters .org-select { min-width: 0; color: var(--app-ink); font-weight: 600; }
.staff-filters :is(input, select) { font-weight: 400; }
.staff-search { position: relative; }
.staff-search .va-icon { position: absolute; inset: 50% auto auto 11px; transform: translateY(-50%); color: var(--app-primary-dark); pointer-events: none; }
.staff-search input { padding-inline-start: 36px; }
.staff-list { border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); box-shadow: var(--app-shadow); }
.staff-rows { gap: 0 !important; }
.staff-row {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.15fr) minmax(0, 1fr) minmax(112px, .65fr) 146px;
  align-items: center;
  gap: 8px 12px;
  padding: 10px 14px;
  overflow-wrap: anywhere;
}
.staff-list-head { padding-block: 9px; border-radius: var(--app-radius) var(--app-radius) 0 0; background: var(--app-primary-soft); color: var(--app-primary-dark); font-size: 13px; font-weight: 700; }
.staff-list-head > :last-child { text-align: end; }
.staff-row + .staff-row { border-top: 1px solid var(--app-line); }
.staff-rows .staff-row:hover, .staff-rows .staff-row:focus-within { background: var(--app-canvas); }
.staff-rows .staff-row:last-child { border-radius: 0 0 var(--app-radius) var(--app-radius); }
.staff-row-actions { display: flex; justify-content: end; }
.staff-row-actions :deep(.va-button) { font-size: 13px; }
.staff-identity, .staff-contact { display: flex; align-items: center; gap: 8px; min-width: 0; }
.staff-identity > div { display: grid; justify-items: start; min-width: 0; gap: 3px; }
.staff-contact { font-size: 13px; color: var(--app-muted); }
.staff-contact .va-icon, .staff-relations .va-icon { flex: none; color: var(--app-primary-dark); font-size: 17px; }
.staff-relations strong { display: flex; align-items: flex-start; gap: 5px; font-size: 13px; }
.staff-relations p { margin: 4px 0 0; font-size: 12px; }
.staff-scope, .staff-role { display: inline-block; padding: 2px 7px; border-radius: 999px; background: #e7f5f2; color: #185d52; font-size: 12px; font-weight: 600; }
.staff-avatar {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  font-weight: 700;
  background: #e1f2ef;
  color: #1c5952;
}
.staff-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  justify-self: start;
  padding: 4px 8px;
  border-radius: 99px;
  font-size: 12px;
  font-weight: 650;
  background: #edf0f2;
  color: #405265;
}
.staff-status::before { content: ''; flex: none; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.staff-status[data-state=active] { background: #e2f3eb; color: #185d44; }
.staff-status[data-state=pending] { background: #fff1d3; color: #74490e; }
.staff-status[data-state=retry] { background: #fae9e6; color: #8b3930; }
.staff-menu summary { width: 44px; height: 44px; }
.staff-rows > :nth-last-child(-n+2):not(:first-child) .farmer-menu-items { inset: auto 0 calc(100% + 5px) auto; }
.staff-dialog.farming-dialog--form { width: min(100% - 32px, 520px); }
.staff-dialog-heading { display: flex; align-items: center; gap: 10px; padding: 0 0 12px; margin-bottom: 14px; border-bottom: 1px solid var(--app-line); }
.staff-dialog-heading h2, .staff-dialog-heading p { margin: 0; }
.staff-dialog-heading p { color: var(--app-muted); }
.staff-modal { display: grid; gap: 14px; }
.staff-modal p { margin: 0; }
.staff-create-fields { display: grid; gap: 12px; min-width: 0; padding: 0; margin: 0; border: 0; }
.staff-create-fields .org-select { color: var(--app-ink); font-weight: 650; }
.staff-create-fields :is(input, select) { font-weight: 400; }
.staff-invite-note { display: flex; align-items: flex-start; gap: 8px; padding: 9px 12px; border-radius: 8px; background: var(--app-primary-soft); color: var(--app-primary-dark); }
.staff-modal .org-actions, .staff-grants .org-actions { justify-content: end; padding-top: 12px; border-top: 1px solid var(--app-line); }
.staff-detail { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; overflow-wrap: anywhere; }
.staff-detail-identity { flex: 1 1 180px; min-width: 0; }
.staff-detail-meta { display: grid; gap: 4px; flex: 1 1 240px; min-width: 0; align-content: start; justify-items: start; }
.staff-detail p { margin: .2rem 0 0; }
.staff-grants h2 { display: flex; align-items: center; gap: 8px; }
.staff-grants h2 .va-icon { color: var(--app-primary-dark); }
.staff-page > .staff-back { gap: 7px; width: fit-content; margin: 0; color: var(--app-primary-dark); font-weight: 650; text-decoration: none; }
.staff-back:hover { text-decoration: underline; }
.staff-status-tabs { flex-wrap: wrap; margin: 0; }
@media (max-width: 1000px) {
  .staff-list { border: 0; background: transparent; box-shadow: none; }
  .staff-list-head { display: none; }
  .staff-page .staff-directory .staff-rows { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px !important; }
  .staff-rows .staff-row:nth-child(n) {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'identity identity' 'relations status' 'contact contact' 'actions actions';
    padding: 10px 12px;
    border: 1px solid var(--app-line);
    border-radius: var(--app-radius);
    background: var(--app-surface);
    box-shadow: var(--app-shadow);
  }
  .staff-identity { grid-area: identity; }
  .staff-contact { grid-area: contact; }
  .staff-relations { grid-area: relations; }
  .staff-row-status { grid-area: status; justify-self: end; }
  .staff-row-actions { grid-area: actions; border-top: 1px solid var(--app-line); padding-top: 6px; }
}
@media (max-width: 700px) {
  .staff-page .staff-directory .staff-rows { grid-template-columns: minmax(0, 1fr); }
  .staff-status-tabs button { padding-inline: 10px; font-size: 13px; }
  .staff-filters { grid-template-columns: minmax(0, 1fr) minmax(0, .8fr); gap: 8px; }
  .staff-filters :is(input, select), .staff-create-fields :is(input, select) { min-height: 48px; font-size: 16px; }
  .staff-menu summary { width: 48px; height: 48px; }
  .staff-detail > :deep(.va-button) { width: 100%; }
  .staff-dialog.farming-dialog--form {
    width: 100%; height: auto; max-height: min(100dvh, 680px); max-width: none;
    margin: auto 0 0; border-radius: 18px 18px 0 0;
    padding: 16px 16px max(16px, env(safe-area-inset-bottom));
    overscroll-behavior: contain;
  }
  .staff-modal .org-actions > :deep(.va-button), .staff-grants .org-actions > :deep(.va-button) { flex: 1 1 auto; }
  .staff-confirm :deep(.farming-dialog-actions .va-button) { flex: 1 1 auto; }
}
</style>
