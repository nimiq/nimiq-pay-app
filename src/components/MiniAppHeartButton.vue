<script setup lang="ts">
import { heart, heartOutline } from 'ionicons/icons'
import { useTemplateRef, watch } from 'vue'
import RoundIconButton from '@/components/RoundIconButton.vue'
import { useApp } from '@/stores/app'

const props = defineProps<{ kept: boolean }>()
const app = useApp()
const button = useTemplateRef('button')

watch(() => props.kept, (kept) => {
  if (kept && app.showAnimations)
    button.value?.$el.firstElementChild.animate({ transform: ['scale(.4)', 'none'] }, { duration: 350, easing: 'cubic-bezier(0.175, 0.885, 0.32, 1.275)' })
}, { flush: 'post' })
</script>

<template>
  <RoundIconButton ref="button" :icon="kept ? heart : heartOutline" :label="$t('My Apps')" :class="{ kept }" :aria-pressed="kept" />
</template>
