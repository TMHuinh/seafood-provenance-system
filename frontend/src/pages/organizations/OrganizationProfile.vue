<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { VaAlert, VaButton } from 'vuestic-ui'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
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
const error = ref('')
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
  saving.value = true
  error.value = ''
  try {
    const profile = {
      name: form.name.trim(), representative: form.representative.trim() || null,
      address: form.address.trim() || null, phone: form.phone.trim() || null,
      email: form.email.trim() || null, taxCode: form.taxCode.trim() || null,
    }
    await api.patch(organizationsPath(orgId), profile)
    await organizations.load()
    await router.push({ name: 'organizations' })
  } catch (cause) {
    error.value = errorText(cause)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="org-page">
    <PageHeader title="Chỉnh sửa hồ sơ đơn vị" />
    <EmptyState v-if="member?.role !== 'OWNER'" title="Chỉ chủ đơn vị được chỉnh sửa hồ sơ" />
    <form v-else class="org-panel org-stack" @submit.prevent="save">
      <VaAlert v-if="error" color="danger" role="alert">{{ error }}</VaAlert>
      <h2>Thông tin đơn vị</h2>
      <div class="org-form-grid">
        <label class="org-select">Tên đơn vị
          <input v-model="form.name" maxlength="255" required :disabled="saving" autocomplete="organization" />
        </label>
        <label class="org-select">Người đại diện
          <input v-model="form.representative" maxlength="255" :disabled="saving" />
        </label>
        <label class="org-select">Mã số thuế hoặc đăng ký kinh doanh
          <input v-model="form.taxCode" maxlength="50" :disabled="saving" />
        </label>
      </div>
      <h2>Địa chỉ và liên hệ</h2>
      <div class="org-form-grid">
        <label class="org-select">Địa chỉ
          <input v-model="form.address" maxlength="1000" :disabled="saving" autocomplete="street-address" />
        </label>
        <label class="org-select">Số điện thoại
          <input v-model="form.phone" type="tel" maxlength="20" :disabled="saving" autocomplete="tel" />
        </label>
        <label class="org-select">Email
          <input v-model="form.email" type="email" maxlength="255" :disabled="saving" autocomplete="email" />
        </label>
      </div>
      <div class="org-actions">
        <VaButton type="submit" :loading="saving" :disabled="saving">Lưu hồ sơ</VaButton>
        <VaButton :to="{ name: 'organizations' }" preset="secondary" :disabled="saving">Hủy</VaButton>
      </div>
    </form>
  </section>
</template>
