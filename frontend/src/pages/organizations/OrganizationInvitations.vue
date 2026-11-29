<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { VaAlert, VaButton } from 'vuestic-ui'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import PageHeader from '../../components/PageHeader.vue'
import { date, errorText, invitationPath, joinRequestPath, invitationStatusLabels, type OrganizationInvitation } from './model'
import { useOrganizationData } from './useOrganizationData'

const route = useRoute()
const org = computed(() => typeof route.query.org === 'string' ? route.query.org : undefined)
const kind = computed(() => route.query.kind === 'staff' ? 'STAFF' : route.query.kind === 'household' ? 'HOUSEHOLD' : route.query.kind === 'request' ? 'HOUSEHOLD_REQUEST' : null)
const scope = computed(() => [org.value, kind.value] as const)
const { data, loading, error, load } = useOrganizationData(scope,
  () => api.get<{ invitations: OrganizationInvitation[] }>('/organizations/invitations'))
const view = ref('all')
const invitations = computed(() => (data.value?.invitations ?? []).filter(item => {
  if (kind.value && item.kind !== kind.value) return false
  if (org.value && item.organization_id !== org.value && item.target_organization_id !== org.value) return false
  if (view.value === 'history') return item.status !== 'PENDING'
  if (view.value === 'received') return item.canRespond && (!org.value || item.target_organization_id === org.value)
  if (view.value === 'sent') return item.canCancel && (!org.value || item.organization_id === org.value)
  return true
}))
const saving = ref('')
const actionError = ref('')
const success = ref('')
watch(scope, () => { actionError.value = ''; success.value = '' })

async function cancel(item: OrganizationInvitation) {
  const label = item.kind === 'HOUSEHOLD_REQUEST' ? 'yêu cầu' : 'lời mời'
  if (saving.value || !window.confirm(`Hủy ${label} này? Người nhận sẽ không còn có thể chấp nhận.`)) return
  const context = scope.value
  saving.value = item.id
  actionError.value = ''
  success.value = ''
  try {
    await api.post(`${item.kind === 'HOUSEHOLD_REQUEST' ? joinRequestPath(item.id) : invitationPath(item.id)}/cancel`)
    if (scope.value === context) {
      success.value = `Đã hủy ${label}.`
      await load()
    }
  } catch (cause) {
    if (scope.value === context) actionError.value = errorText(cause)
  } finally {
    saving.value = ''
  }
}
</script>

<template>
  <main class="page-container org-page" :aria-busy="loading">
    <RouterLink :to="{ name: 'organizations', query: { org } }">← Tổ chức của tôi</RouterLink>
    <PageHeader title="Lời mời và yêu cầu gia nhập">
      <template #actions>
        <VaButton preset="secondary" :to="{ name: 'org-invitations', query: { org } }">Tất cả loại</VaButton>
        <VaButton preset="secondary" :to="{ name: 'org-invitations', query: { org, kind: 'household' } }">Hộ nuôi</VaButton>
        <VaButton preset="secondary" :to="{ name: 'org-invitations', query: { org, kind: 'staff' } }">Nhân sự</VaButton>
        <VaButton preset="secondary" :to="{ name: 'org-invitations', query: { org, kind: 'request' } }">Yêu cầu gia nhập</VaButton>
        <VaButton v-if="org"  preset="secondary" :to="{ name: 'org-invitations' }">Mọi tổ chức</VaButton>
      </template>
    </PageHeader>
    <VaAlert v-if="success" color="success" outline role="status">{{ success }}</VaAlert>
    <VaAlert v-if="actionError" color="danger" outline role="alert">{{ actionError }}</VaAlert>
    <label class="org-select invitation-filter">Trạng thái xử lý
      <select v-model="view">
        <option value="all">Tất cả</option>
        <option value="received">Đến · cần phản hồi</option>
        <option value="sent">Đã gửi · chờ phản hồi</option>
        <option value="history">Lịch sử</option>
      </select>
    </label>
    <LoadingState v-if="loading" label="Đang tải lời mời…" />
    <VaAlert v-else-if="error" color="danger" role="alert">
      {{ error }} <VaButton size="small" preset="secondary" @click="load">Thử lại</VaButton>
    </VaAlert>
    <EmptyState v-else-if="!invitations.length" title="Không có lời mời hoặc yêu cầu phù hợp" icon="mail" />
    <ul v-else class="org-list">
      <li v-for="item in invitations" :key="item.id" class="org-panel org-row">
        <div>
          <p v-if="item.kind === 'HOUSEHOLD_REQUEST'" class="org-muted">Yêu cầu gia nhập HTX</p>
          <h2>{{ item.organization_name }} → {{ item.target_organization_name || item.target_user_name || 'Nhân sự' }}</h2>
          <p><span class="workspace-badge" :class="{ 'workspace-badge-active': item.status === 'ACCEPTED', 'workspace-badge-neutral': item.status !== 'ACCEPTED' && item.status !== 'PENDING' }">{{ invitationStatusLabels[item.status] }}</span> · Gửi ngày {{ date(item.created_at) }} · Hết hạn {{ date(item.expires_at) }}</p>
          <p v-if="item.sender_name" class="org-muted">Người gửi: {{ item.sender_name }}</p>
        </div>
        <div class="org-actions">
          <VaButton v-if="item.kind === 'HOUSEHOLD_REQUEST'" :to="{ name: 'org-invitation', params: { invitationId: item.id }, query: { org, kind: route.query.kind } }">Xem yêu cầu</VaButton>
          <VaButton v-else-if="item.canRespond && item.status === 'PENDING'" :to="{ name: 'org-invitation', params: { invitationId: item.id }, query: { org, kind: route.query.kind } }">Xem và phản hồi</VaButton>
          <VaButton v-if="item.canCancel && item.status === 'PENDING'" preset="secondary" color="danger" :loading="saving === item.id" :disabled="Boolean(saving)" @click="cancel(item)"> {{ item.kind === 'HOUSEHOLD_REQUEST' ? 'Hủy yêu cầu' : 'Hủy lời mời' }}</VaButton>
        </div>
      </li>
    </ul>
  </main>
</template>

<style src="./organizations.css"></style>
<style scoped>
.invitation-filter { max-width: 20rem; margin-bottom: var(--app-space-4); }
</style>
