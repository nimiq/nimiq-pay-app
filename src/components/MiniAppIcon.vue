<script setup lang="ts">
import { vFadeIn } from '@/composables/fade-in'
import { applyIconFallback } from '@/lib/mini-app-icons'

defineProps<{ src: string, url: string }>()
</script>

<template>
  <img v-fade-in :src="src" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, url)">
</template>
