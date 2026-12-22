<script setup lang="ts">
defineProps<{
  /** The tiles in the way do not fit on the page, so the drop would put the tile back. */
  full: boolean
}>()
</script>

<template>
  <div
    class="pointer-events-none absolute flex items-end justify-center rounded-[22px] border-2 border-dashed pb-1.5"
    :class="full ? 'border-cherry/60 bg-cherry/[0.07]' : 'border-sky/[0.35] bg-sky/[0.06]'"
  >
    <span v-if="full" class="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-cherry shadow-card">{{ $t('No room') }}</span>
  </div>
</template>
