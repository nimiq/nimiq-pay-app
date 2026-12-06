<script setup lang="ts">
import { IonIcon } from '@ionic/vue'
import { search } from 'ionicons/icons'
</script>

<template>
  <section class="flex h-full flex-col bg-[var(--colors-gray)] pt-[var(--ion-safe-area-top,0px)]">
    <header class="flex h-14 shrink-0 items-center justify-between pl-[17px] pr-3">
      <h1 class="text-2xl font-bold text-space">
        {{ $t('My Apps') }}
      </h1>
      <button
        type="button"
        :aria-label="$t('Search Mini Apps')"
        class="grid size-9 place-items-center rounded-full bg-space/[0.06] text-space transition-colors active:bg-space/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
      >
        <IonIcon :icon="search" class="size-[18px]" aria-hidden="true" />
      </button>
    </header>
    <div class="min-h-0 flex-1 pb-[30px]" />
  </section>
</template>
