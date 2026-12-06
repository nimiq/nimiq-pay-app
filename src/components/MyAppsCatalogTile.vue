<script setup lang="ts">
import { computed } from 'vue'
import AppsAddIcon from '@/components/icons/apps-add.vue'
import ArrowUpRightIcon from '@/components/icons/arrow-up-right.vue'
import MyAppsAppTile from '@/components/MyAppsAppTile.vue'

const { w, h, lifted = false } = defineProps<{
  w: number
  h: number
  /** Held in My Apps: a deeper shadow. */
  lifted?: boolean
}>()

const isNarrow = computed(() => w < 3)
</script>

<template>
  <MyAppsAppTile v-if="w === 1" :name="$t('Catalog')" :lifted="lifted">
    <template #frame>
      <slot name="frame" />
    </template>
    <template #logo>
      <span class="grid size-full place-items-center text-white" style="background: var(--radial-gradient-light-blue)">
        <AppsAddIcon class="size-7" aria-hidden="true" />
      </span>
    </template>
  </MyAppsAppTile>
  <button
    v-else
    type="button"
    class="relative flex size-full min-w-0 overflow-hidden rounded-md bg-white p-3.5 text-left text-space transition-[transform,box-shadow] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky motion-reduce:transition-none"
    :class="[h === 1 ? 'items-center' : 'flex-col justify-between', isNarrow ? 'gap-2.5' : 'gap-3', lifted ? 'shadow-[0_20px_44px_rgba(31,35,72,0.24),0_4px_10px_rgba(31,35,72,0.1)]' : 'shadow-card active:scale-[0.98]']"
  >
    <span
      class="grid shrink-0 place-items-center rounded-full text-white"
      :class="isNarrow ? 'size-10' : 'size-[52px]'"
      style="background: var(--radial-gradient-light-blue)"
      aria-hidden="true"
    >
      <AppsAddIcon :class="isNarrow ? 'size-[18px]' : 'size-6'" />
    </span>
    <span class="flex min-w-0 flex-col gap-px" :class="{ 'flex-1': h === 1, 'order-last': h > 1 }">
      <span class="truncate font-extrabold leading-tight" :class="isNarrow ? 'text-[15px]' : 'text-[17px]'">{{ isNarrow ? $t('Catalog') : $t('Mini App Catalog') }}</span>
      <span class="text-space/50" :class="isNarrow ? 'truncate text-xs' : 'line-clamp-2 text-[13px] leading-snug'">{{ isNarrow ? $t('Add apps') : $t('Add apps to pay, save and earn') }}</span>
    </span>
    <span
      class="grid shrink-0 place-items-center rounded-full bg-sky/10 text-sky"
      :class="[isNarrow ? 'size-[26px]' : 'size-8', { 'absolute right-3.5 top-3.5': h > 1 }]"
      aria-hidden="true"
    >
      <ArrowUpRightIcon :class="isNarrow ? 'size-[13px]' : 'size-[15px]'" />
    </span>
  </button>
</template>
