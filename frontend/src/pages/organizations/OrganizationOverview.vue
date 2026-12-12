<script setup lang="ts">
import { computed } from 'vue'
import { VaButton, VaIcon } from 'vuestic-ui'
import EmptyState from '../../components/EmptyState.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { roleLabels } from './model'

const organizations = useOrganizationsStore()
const current = computed(() => organizations.current)
const owner = computed(() => current.value?.role === 'OWNER')
const workplace = computed(() => current.value?.farms.find(farm => farm.id === current.value?.farmId)?.name)
const profileGroups = computed(() => {
  const profile = current.value?.organizationProfile
  return [
    { title: 'Thông tin chung', icon: 'info', fields: [
      { label: 'Tên đơn vị', value: current.value?.organizationName },
      { label: 'Loại đơn vị', value: 'Đơn vị nuôi trồng thủy sản' },
      { label: 'Người đại diện', value: profile?.representative },
    ] },
    { title: 'Liên hệ', icon: 'contact_phone', fields: [
      { label: 'Số điện thoại', value: profile?.phone },
      { label: 'Email', value: profile?.email },
    ] },
    { title: 'Địa chỉ', icon: 'location_on', fields: [{ label: 'Địa chỉ đơn vị', value: profile?.address }] },
    { title: 'Thông tin pháp lý', icon: 'article', fields: [{ label: 'Mã số thuế hoặc đăng ký kinh doanh', value: profile?.taxCode }] },
  ]
})
</script>

<template>
  <div class="org-page unit-page">
    <FarmerHero title="Thông tin đơn vị" :description="owner ? 'Hồ sơ, địa chỉ và thông tin liên hệ của đơn vị nuôi trồng.' : 'Xem cơ sở làm việc và các ao được giao.'" />
    <template v-if="current">
      <section class="production-panel unit-profile" aria-labelledby="unit-profile-name">
        <span class="production-icon unit-emblem"><VaIcon name="domain" size="1em" aria-hidden="true" /></span>
        <div class="unit-identity">
          <h2 id="unit-profile-name">{{ current.organizationName }}</h2>
          <p>Đơn vị nuôi trồng thủy sản</p>
          <span class="unit-role"><VaIcon name="badge" aria-hidden="true" /> {{ roleLabels[current.role] }}</span>
        </div>
        <VaButton v-if="owner" icon="edit" :to="{ name: 'org-profile', params: { orgId: current.organizationId } }">Chỉnh sửa hồ sơ</VaButton>
      </section>
      <div v-if="owner" class="unit-grid">
        <section v-for="group in profileGroups" :key="group.title" class="production-panel unit-panel">
          <h2><VaIcon :name="group.icon" aria-hidden="true" /> {{ group.title }}</h2>
          <dl class="production-facts">
            <div v-for="field in group.fields" :key="field.label">
              <dt>{{ field.label }}</dt><dd :class="{ 'unit-value-missing': !field.value }">{{ field.value || 'Chưa cập nhật' }}</dd>
            </div>
          </dl>
        </section>
      </div>
      <div v-else class="unit-grid employee-workplace">
        <section class="production-panel unit-panel">
          <h2><VaIcon name="location_on" aria-hidden="true" /> Cơ sở làm việc</h2>
          <p class="workplace-name">{{ workplace || 'Chưa có cơ sở làm việc' }}</p>
        </section>
        <section class="production-panel unit-panel">
          <h2><VaIcon name="water" aria-hidden="true" /> Ao được giao</h2>
          <p v-if="!current.ponds.length" class="workplace-name org-muted">Chủ đơn vị chưa giao ao cho bạn.</p>
          <ul v-else class="org-list unit-ponds">
            <li v-for="pond in current.ponds" :key="pond.pondId">
              <div><strong>{{ pond.name }}</strong><small>{{ pond.code }}</small></div>
              <VaButton preset="secondary" :to="{ name: 'pond-detail', params: { farmId: pond.farmId, pondId: pond.pondId } }">Mở ao</VaButton>
            </li>
          </ul>
        </section>
      </div>
      <nav class="production-panel unit-actions" aria-label="Thao tác hồ sơ">
        <VaButton v-if="owner" :to="{ name: 'org-staff', params: { orgId: current.organizationId } }" preset="secondary" border-color="primary" icon="groups">Quản lý nhân viên</VaButton>
        <VaButton preset="secondary" border-color="primary" icon="person" :to="{ name: 'personal-profile' }">Hồ sơ cá nhân</VaButton>
      </nav>
    </template>
    <EmptyState v-else title="Chưa có đơn vị nuôi trồng"
      description="Nếu có nơi làm việc mới, hãy mở liên kết xác nhận được gửi đến email của bạn.">
      <VaButton preset="secondary" :to="{ name: 'personal-profile' }">Xem hồ sơ cá nhân</VaButton>
    </EmptyState>
  </div>
</template>

<style scoped>
.unit-profile {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: 16px 20px;
}
.unit-profile::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0 0 0 auto;
  width: min(40%, 360px);
  border-radius: inherit;
  background: url('../../assets/farmer-waves.svg') right bottom / 100% auto no-repeat;
  mask-image: linear-gradient(to right, transparent, black);
  opacity: .5;
  pointer-events: none;
}
.unit-emblem { width: 72px; height: 72px; font-size: 36px; border-radius: 20px; }
.unit-identity { min-width: 0; overflow-wrap: anywhere; }
.unit-identity h2 { margin: 0; color: var(--app-ink); font-size: clamp(20px, 2vw, 28px); font-weight: 700; line-height: 1.25; letter-spacing: -.02em; }
.unit-identity p { margin: 4px 0 8px; color: var(--app-muted); font-size: 14px; }
.unit-role { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border-radius: 999px; background: var(--app-primary-soft); color: var(--app-primary-dark); font-size: 12px; font-weight: 650; }
.unit-role .va-icon { font-size: 15px; }
.unit-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.employee-workplace { align-items: start; }
.unit-panel { padding: 0; }
.unit-panel h2 {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 10px 16px;
  border-bottom: 1px solid var(--app-line);
  border-radius: calc(var(--app-radius) - 1px) calc(var(--app-radius) - 1px) 0 0;
  background: var(--app-canvas);
  color: var(--app-primary-dark);
  font-size: 16px;
  font-weight: 700;
}
.unit-panel h2 .va-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: var(--app-control-radius);
  background: var(--app-primary-soft);
  font-size: 18px;
}
.unit-panel .production-facts { margin: 0; padding: 4px 16px; }
.unit-panel .production-facts div { align-items: start; padding-block: 10px; }
.unit-panel .production-facts dt { overflow-wrap: anywhere; }
.unit-panel .production-facts dd { color: var(--app-ink); white-space: pre-line; }
.unit-panel .production-facts .unit-value-missing { color: var(--app-muted); font-weight: 500; }
.workplace-name, .unit-ponds { margin: 0; padding: 12px 14px; overflow-wrap: anywhere; }
.unit-ponds > li { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.unit-ponds > li + li { padding-top: 8px; border-top: 1px solid var(--app-line); }
.unit-ponds small { display: block; color: var(--app-muted); }
.unit-ponds :deep(.va-button) { flex: none; }
.unit-actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px; }
.unit-profile > :deep(.va-button),
.unit-actions :deep(.va-button) {
  --va-button-content-px: 16px;
  --va-button-font-size: 14px;
  --va-button-border-radius: var(--app-control-radius);
  text-decoration: none;
}
.unit-page :deep(.va-button__left-icon) { font-size: 18px; margin-inline-end: 8px; }
:global(.farmer-native .unit-page .unit-grid) { grid-template-columns: minmax(0, 1fr); }
:global(.farmer-native .unit-page .va-button) { min-height: 48px; }
@media (max-width: 700px) {
  .unit-grid { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .unit-profile { grid-template-columns: auto minmax(0, 1fr); gap: 12px; padding: 14px; }
  .unit-profile::before { display: none; }
  .unit-emblem { width: 56px; height: 56px; font-size: 30px; border-radius: 16px; }
  .unit-profile > :deep(.va-button) { grid-column: 1 / -1; }
  .unit-actions { display: grid; grid-template-columns: minmax(0, 1fr); padding: 12px; }
}
</style>
