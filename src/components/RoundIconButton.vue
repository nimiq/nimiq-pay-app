<script setup lang="ts">
import { IonIcon } from '@ionic/vue'

defineProps<{ icon: string, label: string }>()
</script>

<template>
  <button class="round" :aria-label="label">
    <IonIcon :icon="icon" />
  </button>
</template>

<style scoped>
.round { contain: layout; display: grid; place-items: center; flex: none; border-radius: 50%; width: 40px; height: 40px; font-size: 20px; --ionicon-stroke-width: 48px; }
.round::before { content: ''; position: absolute; inset: -12%; border-radius: 50%; }
</style>
