<script setup lang="ts">
import { applyIconFallback } from '@/lib/mini-app-icons'

defineProps<{
  name: string
  icon?: string
  appUrl?: string
}>()
</script>

<template>
  <button type="button" class="group flex size-full min-w-0 flex-col items-center justify-center gap-[7px] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky">
    <span class="grid size-[60px] shrink-0 place-items-center overflow-hidden rounded-full bg-white shadow-card transition-transform duration-150 ease-out group-active:scale-95 motion-reduce:transition-none">
      <slot name="logo">
        <img :src="icon" alt="" class="size-full object-cover" decoding="async" referrerpolicy="no-referrer" @error="appUrl && applyIconFallback($event, appUrl)">
      </slot>
    </span>
    <span class="max-w-full truncate px-0.5 text-xs font-bold leading-tight text-space">{{ name }}</span>
  </button>
</template>
