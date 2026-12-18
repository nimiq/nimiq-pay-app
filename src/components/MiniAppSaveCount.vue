<script setup lang="ts">
import { IonIcon } from '@ionic/vue'
import { heart, heartOutline } from 'ionicons/icons'
import { computed } from 'vue'
import { useApp } from '@/stores/app'

const props = defineProps<{ count: number, saved?: boolean }>()
const label = computed(() => formatCount(Math.max(props.count, props.saved ? 1 : 0), useApp().language))
</script>

<script lang="ts">
const formats = new Map<string, Intl.NumberFormat>()

export function formatCount(count: number, language: string) {
  const format = formats.get(language) ?? new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 })
  formats.set(language, format)
  return format.format(count)
}
</script>

<template>
  <span><IonIcon :icon="saved ? heart : heartOutline" class="mr-[3px] align-[-2px]" :class="{ 'text-[#ff6b3d]': saved }" />{{ label }}</span>
</template>
