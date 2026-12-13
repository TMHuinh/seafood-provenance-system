<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { VaButton } from 'vuestic-ui'
import PageHeader from '../../components/PageHeader.vue'
import { useAuthStore } from '../../stores/auth.store'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { roleLabels } from '../organizations/model'
import { ROLE_LABELS } from '../../types'
import '../organizations/organizations.css'

const auth = useAuthStore()
const organizations = useOrganizationsStore()
const editing = ref(false)
const saving = ref(false)
const nameInput = ref<HTMLInputElement>()
const fullName = ref('')
const phone = ref('')
const error = ref('')
const notice = ref('')
let original = { fullName: '', phone: '' }

async function edit() {
  if (!auth.user) return
  original = { fullName: auth.user.full_name, phone: auth.user.phone ?? '' }
  fullName.value = original.fullName
  phone.value = original.phone
  notice.value = ''
  error.value = ''
  editing.value = true
  await nextTick()
  nameInput.value?.focus()
}

function cancel() {
  error.value = ''
  editing.value = false
}

async function save() {
  if (saving.value) return
  const name = fullName.value.trim()
  const contact = phone.value.trim()
  error.value = ''
  if (!name) {
    error.value = 'Nhập họ và tên.'
    nameInput.value?.focus()
    return
  }
  const changes: { fullName?: string; phone?: string | null } = {}
  if (name !== original.fullName) changes.fullName = name
  if (contact !== original.phone) changes.phone = contact || null
  if (!Object.keys(changes).length) { cancel(); return }
  saving.value = true
  try {
    await auth.updateProfile(changes)
    editing.value = false
    notice.value = 'Đã cập nhật thông tin cá nhân.'
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Không thể lưu thông tin. Vui lòng thử lại.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <main v-if="auth.user" class="page-container org-page" :class="{ 'farming-profile': auth.user.role === 'FARMER' }">
    <PageHeader title="Hồ sơ cá nhân" />
    <section class="org-panel org-stack" aria-label="Thông tin tài khoản">
      <div class="profile-section-heading">
        <h2>Thông tin tài khoản</h2>
        <VaButton v-if="!editing" preset="secondary" icon="edit" @click="edit">Chỉnh sửa</VaButton>
      </div>
      <p v-if="notice" role="status">{{ notice }}</p>
      <form v-if="editing" class="org-stack profile-form" @submit.prevent="save">
        <label>Họ và tên
          <input ref="nameInput" v-model="fullName" name="fullName" autocomplete="name" required maxlength="255" :disabled="saving" />
        </label>
        <label>Số điện thoại
          <input v-model="phone" type="tel" name="phone" autocomplete="tel" maxlength="20" :disabled="saving" />
        </label>
        <p v-if="error" class="profile-error" role="alert">{{ error }}</p>
        <div class="profile-section-heading profile-actions">
          <VaButton type="button" preset="secondary" :disabled="saving" @click="cancel">Hủy</VaButton>
          <VaButton type="submit" :loading="saving" :disabled="saving">Lưu thay đổi</VaButton>
        </div>
      </form>
      <dl>
        <template v-if="!editing">
        <dt>Họ và tên</dt><dd>{{ auth.user.full_name }}</dd>
        <dt>Số điện thoại</dt><dd>{{ auth.user.phone || '—' }}</dd>
        </template>
        <dt>Email</dt><dd>{{ auth.user.email || '—' }}</dd>
        <dt>Vai trò hệ thống</dt><dd>{{ ROLE_LABELS[auth.user.role] }}</dd>
      </dl>
    </section>
    <section v-if="auth.user.role === 'FARMER' && organizations.current" class="org-panel org-stack" aria-label="Nơi làm việc hiện tại">
      <h2>Nơi làm việc hiện tại</h2>
      <dl>
        <dt>Đơn vị</dt><dd>{{ organizations.current.organizationName }}</dd>
        <dt>Vai trò tại đơn vị</dt><dd>{{ roleLabels[organizations.current.role] }}</dd>
        <template v-if="organizations.current.farmId">
          <dt>Cơ sở</dt><dd>{{ organizations.current.farms.find(farm => farm.id === organizations.current?.farmId)?.name || '—' }}</dd>
        </template>
      </dl>
      <RouterLink :to="{ name: 'organizations' }">Xem thông tin đơn vị</RouterLink>
    </section>
  </main>
</template>

<style scoped>
.profile-section-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.profile-section-heading h2 { margin: 0; }
.profile-form label { display: grid; gap: 6px; font-size: var(--app-text-sm); font-weight: 650; }
.profile-form input { width: 100%; min-height: var(--app-control-height); padding: 8px 12px; border: 1px solid var(--app-control-line); border-radius: var(--app-control-radius); font: inherit; color: var(--app-ink); background: var(--app-surface); }
.profile-error { color: var(--app-danger); }
.profile-actions { justify-content: flex-end; }
.farming-profile {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--app-space-4);
  align-items: start;
}
.farming-profile > :first-child { grid-column: 1 / -1; margin-bottom: 0; }
.farming-profile > section { min-width: 0; margin: 0; }
.farming-profile > section:only-of-type { grid-column: 1 / -1; }
.farming-profile a { display: inline-flex; align-items: center; min-height: var(--app-control-height); }
@media (max-width: 900px) {
  .farming-profile { grid-template-columns: 1fr; }
}
</style>
