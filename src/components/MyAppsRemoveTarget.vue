<script setup lang="ts">
import RemoveIcon from '@/components/icons/remove.vue'

defineProps<{
  /** The finger is over Remove. */
  active: boolean
  /** The dragged tile is the catalog, which stays: the pill never turns red. */
  catalog: boolean
}>()
</script>

<template>
  <div
    class="pointer-events-none flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-bold shadow-[0_6px_18px_rgba(31,35,72,0.14)]"
    :class="active && !catalog ? 'scale-[1.06] bg-cherry text-white' : ['bg-white', catalog ? 'text-space/50' : 'text-space']"
  >
    <RemoveIcon class="size-4 shrink-0" aria-hidden="true" />
    {{ catalog ? $t('The catalog stays') : $t('Remove') }}
  </div>
</template>
