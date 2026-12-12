<script setup lang="ts">
import { notify } from '../../components/feedback'
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { VaAlert, VaButton, VaIcon } from 'vuestic-ui'
import EmptyState from '../../components/EmptyState.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import { api } from '../../api/client'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { errorText, organizationsPath } from './model'

const props = defineProps<{ orgId: string }>()
const router = useRouter()
const organizations = useOrganizationsStore()
const member = computed(() => organizations.memberships.find(item => item.organizationId === props.orgId))
const form = reactive({
  name: '',
  representative: '', address: '', phone: '', email: '', taxCode: '',
})
const saving = ref(false)
const saveError = ref('')
watch(member, value => {
  form.name = value?.organizationName ?? ''
  form.representative = value?.organizationProfile?.representative ?? ''
  form.address = value?.organizationProfile?.address ?? ''
  form.phone = value?.organizationProfile?.phone ?? ''
  form.email = value?.organizationProfile?.email ?? ''
  form.taxCode = value?.organizationProfile?.taxCode ?? ''
}, { immediate: true })

async function save() {
  if (saving.value || member.value?.role !== 'OWNER') return
  const orgId = props.orgId
  saveError.value = ''
  saving.value = true
  try {
    const profile = {
      name: form.name.trim(), representative: form.representative.trim() || null,
      address: form.address.trim() || null, phone: form.phone.trim() || null,
      email: form.email.trim() || null, taxCode: form.taxCode.trim() || null,
    }
    await api.patch(organizationsPath(orgId), profile)
    await organizations.load()
    if (organizations.error) notify('warning', 'Đã lưu hồ sơ. Không tải lại được thông tin đơn vị.')
    else notify('success', 'Đã lưu hồ sơ đơn vị.')
    await router.push({ name: 'organizations' })
  } catch (cause) {
    saveError.value = errorText(cause)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="org-page unit-edit-page">
    <FarmerHero title="Chỉnh sửa hồ sơ đơn vị" :context="member?.organizationName" description="Cập nhật thông tin chung, liên hệ và địa chỉ của đơn vị." />
    <EmptyState v-if="member?.role !== 'OWNER'" title="Chỉ chủ đơn vị được chỉnh sửa hồ sơ" />
    <form v-else class="production-panel unit-edit" :aria-busy="saving" @submit.prevent="save">
      <div class="edit-grid">
        <fieldset :disabled="saving">
          <legend><VaIcon name="domain" aria-hidden="true" /> Thông tin chung</legend>
          <label class="org-select">Tên đơn vị <span class="required-label">(bắt buộc)</span>
            <input v-model="form.name" maxlength="255" required autocomplete="organization" />
          </label>
          <label class="org-select">Người đại diện
            <input v-model="form.representative" maxlength="255" />
          </label>
          <label class="org-select">Mã số thuế hoặc đăng ký kinh doanh
            <input v-model="form.taxCode" maxlength="50" />
          </label>
        </fieldset>
        <fieldset :disabled="saving">
          <legend><VaIcon name="contact_phone" aria-hidden="true" /> Liên hệ và địa chỉ</legend>
          <label class="org-select">Số điện thoại
            <input v-model="form.phone" type="tel" maxlength="20" autocomplete="tel" />
          </label>
          <label class="org-select">Email
            <input v-model="form.email" type="email" maxlength="255" autocomplete="email" />
          </label>
          <label class="org-select">Địa chỉ
            <textarea v-model="form.address" maxlength="1000" autocomplete="street-address" rows="2" />
          </label>
        </fieldset>
      </div>
      <VaAlert v-if="saveError" color="danger" role="alert">{{ saveError }}</VaAlert>
      <div class="org-actions">
        <VaButton :to="{ name: 'organizations' }" preset="secondary" :disabled="saving">Hủy</VaButton>
        <VaButton type="submit" icon="check" :loading="saving" :disabled="saving">Lưu hồ sơ</VaButton>
      </div>
    </form>
  </section>
</template>

<style scoped>
.unit-edit { display: grid; gap: 16px; width: min(100%, 960px); }
.edit-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 14px; }
.edit-grid fieldset { display: grid; gap: 12px; min-width: 0; margin: 0; padding: 12px; border: 1px solid var(--app-line); border-radius: 10px; background: var(--app-canvas); }
.edit-grid legend { padding: 4px 8px; border-radius: 8px; color: var(--app-primary-dark); background: var(--app-primary-soft); font-weight: 700; }
.edit-grid legend .va-icon { margin-right: 4px; }
.edit-grid .org-select { display: block; color: var(--app-ink); font-weight: 600; }
.edit-grid .org-select :is(input, textarea) { display: block; margin-top: 5px; font-weight: 400; }
.edit-grid textarea { resize: vertical; }
.required-label { color: var(--app-muted); font-size: .85em; font-weight: 400; }
.unit-edit .org-actions { justify-content: flex-end; padding-top: 12px; border-top: 1px solid var(--app-line); }
@media (max-width: 700px) {
  .edit-grid { grid-template-columns: minmax(0, 1fr); }
  .edit-grid .org-select :is(input, textarea) { min-height: 48px; font-size: 16px; }
  .unit-edit .org-actions > :deep(.va-button) { flex: 1; }
}
</style>
