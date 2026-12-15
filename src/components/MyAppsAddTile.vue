<script setup lang="ts">
import { IonIcon } from '@ionic/vue'
import { add } from 'ionicons/icons'
</script>

<template>
  <button type="button" class="group flex size-full min-w-0 flex-col items-center justify-center gap-[7px] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky">
    <span class="grid size-[60px] shrink-0 place-items-center rounded-[24%] border-2 border-dashed border-space/15 text-space/40 transition-[transform,background-color] duration-150 ease-out group-active:scale-95 group-active:bg-space/[0.06] motion-reduce:transition-none">
      <IonIcon :icon="add" class="size-5" aria-hidden="true" />
    </span>
    <span class="max-w-full truncate px-0.5 text-xs font-bold leading-tight text-space/50">{{ $t('Add app') }}</span>
  </button>
</template>
