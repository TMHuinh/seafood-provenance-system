<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api } from '../../api/client'
import FarmingDialog from '../../components/farming/FarmingDialog.vue'
import { useAuthStore } from '../../stores/auth.store'
import { ROLE_LABELS, type Role } from '../../types'
import AdminPage from './AdminPage.vue'
import AdminBadge from './AdminBadge.vue'
import AdminResults from './AdminResults.vue'
import { date, errorText, label, useAdminData, useAdminQuery, type Page } from './admin-data'

interface User {
  id: string; full_name: string; email: string; role: Role; status: boolean; created_at: string
  units: { id: string; name: string; role: string | null }[]
}
interface Audit { id: string; actor: string | null; status: boolean; reason: string; created_at: string }
const { value, update, url } = useAdminQuery()
const { data, busy, error, load } = useAdminData<Page<User>>(() => url('/users', ['search', 'role', 'status', 'unitId', 'page']))
const me = useAuthStore()
const search = ref('')
const role = ref('')
const status = ref('')
watch(() => [value('search'), value('role'), value('status')], ([s, r, a]) => {
  search.value = s ?? ''; role.value = r ?? ''; status.value = a ?? ''
}, { immediate: true })
const selected = ref<User>()
const historyUser = ref<User>()
const historyPage = ref(1)
const history = useAdminData<Page<Audit>>(() => historyUser.value ? `/users/${historyUser.value.id}/history?page=${historyPage.value}` : null)
const reason = ref('')
const saving = ref(false)
const saveError = ref('')
const feedback = ref('')
const action = computed(() => selected.value?.status ? 'Khóa tài khoản' : 'Mở khóa tài khoản')
const initials = (user: User) => user.full_name.trim().split(/\s+/).slice(-2).map(part => part.charAt(0)).join('').toUpperCase()
function open(user: User) {
  selected.value = user
  reason.value = ''
  saveError.value = ''
  feedback.value = ''
}
async function save() {
  const user = selected.value
  if (!user || saving.value || reason.value.trim().length < 3) return
  saving.value = true
  saveError.value = ''
  try {
    await api.patch(`/admin/users/${user.id}/status`, { status: !user.status, reason: reason.value.trim() })
    feedback.value = `Đã ${user.status ? 'khóa' : 'mở khóa'} tài khoản ${user.full_name}.`
    selected.value = undefined
    await load()
  } catch (cause) { saveError.value = errorText(cause) }
  finally { saving.value = false }
}
</script>
<template>
  <AdminPage title="Quản lý tài khoản" description="Xem quyền và trạng thái tài khoản trên toàn hệ thống.">
    <form class="admin-filters" aria-label="Lọc tài khoản" @submit.prevent="update({ search, role, status })">
      <label class="admin-search">Tìm tài khoản<input v-model.trim="search" maxlength="100" placeholder="Họ tên hoặc email" /></label>
      <label>Vai trò<select v-model="role"><option value="">Tất cả</option><option v-for="(name, key) in ROLE_LABELS" :key="key" :value="key">{{ name }}</option></select></label>
      <label>Trạng thái<select v-model="status"><option value="">Tất cả</option><option value="active">Đang hoạt động</option><option value="disabled">Đã khóa</option></select></label>
      <button class="admin-primary"><span class="material-icons" aria-hidden="true">filter_list</span>Lọc</button><button v-if="value('unitId')" type="button" @click="update({ unitId: '' })">Bỏ lọc đơn vị</button>
    </form>
    <p v-if="feedback" role="status">{{ feedback }}</p>
    <AdminResults :busy="busy" :error="error" :count="data?.count" :page="Number(value('page') || 1)" @retry="load" @page="update({ page: String($event) })">
      <div v-if="data" class="admin-table-wrap"><table class="admin-table admin-card-table" role="table" aria-label="Danh sách tài khoản">
        <thead><tr><th>Tài khoản</th><th>Vai trò</th><th>Đơn vị</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
        <tbody><tr v-for="user in data.items" :key="user.id">
          <td class="admin-cell-main"><div class="admin-avatar"><span aria-hidden="true">{{ initials(user) }}</span>
            <div><strong>{{ user.full_name }}</strong><small>{{ user.email }}</small><small>Tham gia {{ date(user.created_at) }}</small></div></div></td>
          <td data-label="Vai trò"><AdminBadge :status="user.role" :text="ROLE_LABELS[user.role]" /></td>
          <td data-label="Đơn vị"><ul v-if="user.units.length"><li v-for="unit in user.units" :key="unit.id">
            <RouterLink :to="{ name: 'admin-units', params: { id: unit.id } }">{{ unit.name }}</RouterLink><small v-if="unit.role">{{ label(unit.role) }}</small>
          </li></ul><span v-else>—</span></td>
          <td data-label="Trạng thái"><AdminBadge :status="user.status ? 'ACTIVE' : 'REVOKED'" :text="user.status ? 'Đang hoạt động' : 'Đã khóa'" /></td>
          <td class="admin-cell-actions"><div class="admin-actions"><button type="button" @click="historyPage = 1; historyUser = user"><span class="material-icons" aria-hidden="true">history</span>Lịch sử</button>
            <button type="button" :class="{ 'admin-danger': user.status }" :disabled="me.user?.id === user.id" @click="open(user)">{{ user.status ? 'Khóa' : 'Mở khóa' }}</button></div></td>
        </tr></tbody>
      </table></div>
    </AdminResults>
    <FarmingDialog :model-value="!!selected" :title="action" :busy="saving" @update:model-value="selected = undefined">
      <form id="admin-account-status" @submit.prevent="save">
        <header v-if="selected" class="admin-user-identity admin-avatar">
          <span aria-hidden="true">{{ initials(selected) }}</span>
          <div><strong>{{ selected.full_name }}</strong><p class="admin-muted">{{ selected.email }}</p></div>
        </header>
        <label class="admin-field">Lý do<textarea v-model="reason" required minlength="3" maxlength="500" rows="3" placeholder="Nhập lý do để lưu vào lịch sử tài khoản" /></label>
        <p v-if="saveError" class="admin-error" role="alert">{{ saveError }}</p>
      </form>
      <template #actions><button :disabled="saving" @click="selected = undefined">Hủy</button>
        <button class="admin-primary" form="admin-account-status" :disabled="saving || reason.trim().length < 3">{{ saving ? 'Đang lưu…' : action }}</button></template>
    </FarmingDialog>
    <FarmingDialog :model-value="!!historyUser" :title="`Lịch sử tài khoản ${historyUser?.full_name ?? ''}`" @update:model-value="historyUser = undefined">
      <AdminResults class="admin-audit" :busy="history.busy.value" :error="history.error.value" :count="history.data.value?.count" :page="historyPage"
        empty="Chưa có thay đổi trạng thái được ghi lại." @retry="history.load" @page="historyPage = $event">
        <ul class="admin-console-list"><li v-for="event in history.data.value?.items" :key="event.id">
          <div><AdminBadge :status="event.status ? 'ACTIVE' : 'REVOKED'" :text="event.status ? 'Mở khóa' : 'Khóa'" /><p>{{ event.reason }}</p></div>
          <small>{{ event.actor || 'Tài khoản đã xóa' }} · {{ date(event.created_at, true) }}</small>
        </li></ul>
      </AdminResults>
      <template #actions><button @click="historyUser = undefined">Đóng</button></template>
    </FarmingDialog>
  </AdminPage>
</template>
<style scoped>
.admin-user-identity { margin-bottom: 16px; padding: 12px; background: var(--app-canvas); border-radius: var(--app-control-radius); }
.admin-audit li { padding-inline: 12px; }
.admin-audit li p { margin-top: 6px; }
</style>
