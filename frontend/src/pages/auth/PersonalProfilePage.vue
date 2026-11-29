<script setup lang="ts">
import PageHeader from '../../components/PageHeader.vue'
import { useAuthStore } from '../../stores/auth.store'
import { ROLE_LABELS } from '../../types'
import '../organizations/organizations.css'

const auth = useAuthStore()
</script>

<template>
  <main v-if="auth.user" class="page-container org-page">
    <PageHeader title="Hồ sơ cá nhân" />
    <section class="org-panel org-stack" aria-label="Thông tin tài khoản">
      <dl>
        <dt>Họ và tên</dt><dd>{{ auth.user.full_name }}</dd>
        <dt>Email</dt><dd>{{ auth.user.email || '—' }}</dd>
        <dt>Số điện thoại</dt><dd>{{ auth.user.phone || '—' }}</dd>
        <dt>Vai trò hệ thống</dt><dd>{{ ROLE_LABELS[auth.user.role] }}</dd>
      </dl>
    </section>
  </main>
</template>
