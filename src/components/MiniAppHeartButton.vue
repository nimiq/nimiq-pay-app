<script setup lang="ts">
import { heart, heartOutline } from 'ionicons/icons'
import RoundIconButton from '@/components/RoundIconButton.vue'

defineProps<{ kept: boolean }>()
</script>

<template>
  <RoundIconButton :icon="kept ? heart : heartOutline" :label="$t('My Apps')" :class="{ kept }" :aria-pressed="kept" />
</template>
