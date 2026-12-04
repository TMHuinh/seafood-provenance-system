<script setup lang="ts">
defineProps<{
  name:
    | 'pin'
    | 'shield'
    | 'copy'
    | 'external'
    | 'water'
    | 'leaf'
    | 'truck'
    | 'box'
    | 'spark'
    | 'book'
    | 'globe'
    | 'up'
    | 'chevron'
}>()
</script>

<template>
  <svg
    class="trace-icon-svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <g v-if="name === 'pin'">
      <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"></path>
      <circle cx="12" cy="10" r="2.5"></circle>
    </g>
    <g v-if="name === 'shield'">
      <path d="M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10Z"></path>
      <path d="m8.5 12 2.5 2.5 4.5-5"></path>
    </g>
    <g v-if="name === 'copy'">
      <rect height="12" rx="2" width="12" x="8" y="8"></rect>
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"></path>
    </g>
    <g v-if="name === 'external'"><path d="M7 17 17 7M7 7h10v10"></path></g>
    <g v-if="name === 'water'">
      <path
        d="M2 9c3 0 3-3 6-3s3 3 6 3 3-3 8-3M2 14c3 0 3-3 6-3s3 3 6 3 3-3 8-3M2 19c3 0 3-3 6-3s3 3 6 3 3-3 8-3"
      ></path>
    </g>
    <g v-if="name === 'leaf'">
      <path d="M20 4c-8 0-15 3-15 10a6 6 0 0 0 6 6c7 0 10-8 9-16ZM4 21 15 10"></path>
    </g>
    <g v-if="name === 'truck'">
      <path d="M2 5h12v13H2zM14 10h4l4 4v4h-8"></path>
      <circle cx="6" cy="18" fill="currentColor" r="2.5" stroke="none"></circle>
      <circle cx="18" cy="18" fill="currentColor" r="2.5" stroke="none"></circle>
    </g>
    <g v-if="name === 'box'">
      <path d="m12 2 10 5v10l-10 5-10-5V7l10-5ZM2 7l10 5 10-5M12 12v10M7 4.5l10 5"></path>
    </g>
    <g v-if="name === 'spark'">
      <path d="m12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6L12 2ZM20 2v4m-2-2h4"></path>
    </g>
    <g v-if="name === 'book'">
      <path
        d="M4 4h7a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H4zM14 7a3 3 0 0 1 3-3h3v14h-3a3 3 0 0 0-3 3"
      ></path>
    </g>
    <g v-if="name === 'globe'">
      <circle cx="12" cy="12" r="9"></circle>
      <path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z"></path>
    </g>
    <g v-if="name === 'up'"><path d="M12 19V5m-6 6 6-6 6 6"></path></g>
    <path v-else-if="name === 'chevron'" d="m6 9 6 6 6-6" />
  </svg>
</template>

<style scoped>
.trace-icon-svg {
  width: 20px;
  height: 20px;
  flex: none;
}
</style>
