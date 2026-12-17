<script setup lang="ts">
import { applyIconFallback } from '@/lib/mini-app-icons'

defineProps<{
  name: string
  icon?: string
  appUrl?: string
  /** Held in My Apps: a deeper shadow under the logo. */
  lifted?: boolean
}>()
</script>

<template>
  <button type="button" class="group flex size-full min-w-0 flex-col items-center justify-center gap-[7px] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky">
    <span class="relative shrink-0">
      <span
        class="grid size-[60px] place-items-center transition-[transform,filter] duration-150 ease-out motion-reduce:transition-none"
        :class="lifted ? '[filter:drop-shadow(0_14px_26px_rgba(31,35,72,0.26))]' : '[filter:drop-shadow(0_6px_14px_rgba(31,35,72,0.1))] group-active:scale-95'"
      >
        <slot name="logo">
          <img :key="icon" :src="icon" alt="" class="size-full rounded-[24%] object-contain data-[icon-fallback=world]:bg-white data-[icon-fallback=world]:p-3" decoding="async" referrerpolicy="no-referrer" @error="appUrl && applyIconFallback($event, appUrl)">
        </slot>
      </span>
      <slot name="frame" />
    </span>
    <span class="max-w-full truncate px-0.5 text-xs font-bold leading-tight text-space">{{ name }}</span>
  </button>
</template>
