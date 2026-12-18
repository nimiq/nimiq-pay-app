<script setup lang="ts">
import { applyIconFallback } from '@/lib/mini-app-icons'

defineProps<{ src: string, url: string }>()
</script>

<template>
  <img :src="src" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, url)">
</template>
