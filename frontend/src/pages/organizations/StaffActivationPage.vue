<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { VaAlert, VaButton, VaIcon, VaInput } from 'vuestic-ui'
import { api, ApiError } from '../../api/client'
import LoadingState from '../../components/LoadingState.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import { notify } from '../../components/feedback'
import { useAuthStore } from '../../stores/auth.store'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { errorText } from './model'
import {
  clearStaffActivation, readStaffActivation, saveStaffActivation, STAFF_ACTIVATION_PATH,
} from './staff-activation'

const router = useRouter()
const auth = useAuthStore()
const organizations = useOrganizationsStore()
const credential = ref(readStaffActivation())
const preview = ref<{ organizationName: string; farmName: string }>()
const error = ref('')
const password = ref('')
const confirmation = ref('')
const loading = ref(false)
const saving = ref(false)
const checkingLink = ref(Boolean(credential.value?.accessToken))
const needsPassword = ref(Boolean(credential.value?.authTokenHash))

function forgetEmailSession(token: string) {
  const verified = { token, authTokenHash: null }
  saveStaffActivation(verified)
  credential.value = verified
}

async function checkLink() {
  const candidate = credential.value
  if (!candidate?.accessToken) return
  checkingLink.value = true
  error.value = ''
  try {
    needsPassword.value = await auth.setupStaff({ token: candidate.token, accessToken: candidate.accessToken })
    if (!needsPassword.value) forgetEmailSession(candidate.token)
  } catch (cause) {
    if (cause instanceof ApiError && (cause.status === 401 || cause.code === 'ACTIVATION_UNAVAILABLE')) {
      forgetEmailSession(candidate.token)
    }
    error.value = errorText(cause)
  } finally {
    checkingLink.value = false
  }
}

onMounted(checkLink)

watch([() => auth.token, credential, checkingLink, needsPassword], async ([session, value, checking, pending], _prior, cleanup) => {
  preview.value = undefined
  const token = value?.token
  if (!session || !token || checking || pending) {
    loading.value = false
    return
  }
  let current = true
  cleanup(() => { current = false })
  loading.value = true
  try {
    const result = await api.post<{ organizationName: string; farmName: string }>(
      '/organizations/staff-activation/preview', { token },
    )
    if (current) preview.value = result
  } catch (cause) {
    if (current) error.value = errorText(cause)
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })

async function setup() {
  const token = credential.value?.token
  const tokenHash = credential.value?.authTokenHash
  const accessToken = credential.value?.accessToken
  if (!token || (!tokenHash && !accessToken) || saving.value) return
  error.value = ''
  if (password.value.length < 8 || password.value !== confirmation.value) {
    error.value = password.value.length < 8
      ? 'Mật khẩu cần có ít nhất 8 ký tự.'
      : 'Hai mật khẩu chưa khớp.'
    return
  }
  saving.value = true
  try {
    await auth.setupStaff({ token, tokenHash: tokenHash ?? undefined, accessToken, password: password.value })
    forgetEmailSession(token)
    needsPassword.value = false
  } catch (cause) {
    if (cause instanceof ApiError && cause.code === 'STAFF_PASSWORD_SET') {
      auth.clearSession()
      forgetEmailSession(token)
      needsPassword.value = false
    }
    error.value = errorText(cause)
  } finally {
    password.value = ''
    confirmation.value = ''
    saving.value = false
  }
}

async function confirm() {
  const token = credential.value?.token
  if (!token || !preview.value || saving.value) return
  error.value = ''
  saving.value = true
  try {
    await api.post('/organizations/staff-activation/confirm', { token })
    notify('success', 'Đã xác nhận nơi làm việc.')
    clearStaffActivation()
    await organizations.load()
    await router.replace({ name: 'home' })
  } catch (cause) {
    notify('error', errorText(cause))
  } finally {
    saving.value = false
  }
}

async function close() {
  clearStaffActivation()
  await router.replace({ name: 'home' })
}

async function switchAccount() {
  const candidate = credential.value
  if (!candidate || saving.value) return
  saving.value = true
  try {
    await auth.logout()
  } catch {
    // The local session is cleared even if the logout request fails.
  } finally {
    saveStaffActivation({ token: candidate.token, authTokenHash: null })
    saving.value = false
  }
  await router.push({ name: 'login', query: { redirect: STAFF_ACTIVATION_PATH } })
}
</script>

<template>
  <main class="activation-layout farmer-v2-modal">
    <section class="activation-card" aria-label="Xác nhận nơi làm việc">
      <FarmerHero title="Xác nhận nơi làm việc" description="Kích hoạt tài khoản nhân viên tại đơn vị nuôi trồng." />
      <div class="activation-content">
        <VaAlert v-if="error" color="danger" role="alert">{{ error }}</VaAlert>
        <template v-if="!credential">
          <p>Liên kết này không khả dụng. Hãy mở lại email xác nhận hoặc nhờ chủ đơn vị gửi liên kết mới.</p>
        </template>
        <LoadingState v-else-if="checkingLink" />
        <template v-else-if="needsPassword">
          <p>Đặt mật khẩu để đăng nhập vào tài khoản nhân viên của bạn.</p>
          <form class="activation-content" @submit.prevent="setup">
            <label class="activation-field" for="staff-password">Mật khẩu mới
              <VaInput id="staff-password" v-model="password" type="password" autocomplete="new-password"
                input-aria-label="Mật khẩu mới" placeholder="Ít nhất 8 ký tự" size="large" :disabled="saving" />
            </label>
            <label class="activation-field" for="staff-password-confirmation">Nhập lại mật khẩu
              <VaInput id="staff-password-confirmation" v-model="confirmation" type="password"
                autocomplete="new-password" input-aria-label="Nhập lại mật khẩu" size="large" :disabled="saving" />
            </label>
            <VaButton type="submit" :loading="saving" :disabled="saving">Đặt mật khẩu và tiếp tục</VaButton>
          </form>
          <RouterLink v-if="error" :to="{ name: 'forgot-password' }">Yêu cầu đặt lại mật khẩu</RouterLink>
        </template>
        <VaButton v-else-if="credential.accessToken" @click="checkLink">Thử lại liên kết</VaButton>
        <template v-else-if="!auth.isAuthenticated">
          <p>Đăng nhập bằng tài khoản có địa chỉ email nhận liên kết để xác nhận nơi làm việc.</p>
          <VaButton :to="{ name: 'login', query: { redirect: STAFF_ACTIVATION_PATH } }">Đăng nhập để tiếp tục</VaButton>
        </template>
        <LoadingState v-else-if="loading" />
        <template v-else-if="preview">
          <dl class="activation-details">
            <div><dt><VaIcon name="domain" aria-hidden="true" /> Đơn vị nuôi trồng</dt><dd>{{ preview.organizationName }}</dd></div>
            <div><dt><VaIcon name="location_on" aria-hidden="true" /> Cơ sở làm việc</dt><dd>{{ preview.farmName }}</dd></div>
          </dl>
          <VaButton icon="check" :loading="saving" :disabled="saving" @click="confirm">Xác nhận</VaButton>
        </template>
        <VaButton v-if="auth.isAuthenticated && error && !needsPassword" preset="secondary" :disabled="saving" @click="switchAccount">
          Đăng nhập bằng tài khoản khác
        </VaButton>
        <VaButton preset="secondary" :disabled="saving || checkingLink" @click="close">{{ credential ? 'Hủy' : 'Về trang chủ' }}</VaButton>
      </div>
    </section>
  </main>
</template>

<style scoped>
.activation-layout {
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
  background: var(--app-canvas);
}
.activation-card {
  width: min(100%, 500px);
  overflow: hidden;
  overflow-wrap: anywhere;
  border: 1px solid var(--app-line);
  border-radius: var(--app-radius);
  background: var(--app-surface);
  box-shadow: var(--app-shadow);
}
.activation-card :deep(.farmer-hero) { border-radius: 0; }
.activation-card :deep(.farmer-hero h1) { font-size: clamp(22px, 4.5vw, 28px); }
.activation-content { display: grid; gap: 1rem; }
.activation-card > .activation-content { padding: clamp(16px, 4vw, 24px); }
.activation-content p { margin: 0; color: var(--app-muted); }
.activation-field { display: grid; gap: .35rem; font-weight: 600; }
.activation-details {
  display: grid;
  margin: 0;
  gap: 0;
  padding: 1rem;
  border-radius: var(--app-control-radius);
  background: var(--app-canvas);
}
.activation-details div + div { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--app-line); }
.activation-details dt { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--app-muted); font-size: .9rem; }
.activation-details dt .va-icon { color: var(--app-primary-dark); font-size: 18px; }
.activation-details dd { margin: 4px 0 0 24px; font-weight: 700; }
.activation-content :deep(.va-button) { min-height: 48px; }
@media (pointer: coarse) { .activation-field :deep(input) { font-size: 16px; } }
</style>
