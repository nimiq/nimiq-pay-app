<script setup lang="ts">
import { IonItem, IonList, IonToggle } from '@ionic/vue'
import { storeToRefs } from 'pinia'
import { trackWidgetsSetting } from '@/lib/analytics'
import { stepEmits } from '@/lib/flows/steps.types'
import { useApp } from '@/stores/app'
import { useFeatureFlags } from '@/stores/feature-flags'

// Declared so Flow's step listeners (e.g. `select`) don't fall through as native DOM listeners on the root.
defineEmits(stepEmits)

const { widgetsEnabled } = storeToRefs(useApp())
const { widgetsSwitchedOff } = storeToRefs(useFeatureFlags())
</script>

<template>
  <div class="w-full flex flex-col pt-4">
    <IonList lines="none">
      <IonItem>
        <IonToggle :checked="widgetsEnabled" :disabled="widgetsSwitchedOff" @ion-change="widgetsEnabled = $event.detail.checked; trackWidgetsSetting($event.detail.checked)">
          {{ $t('Home screen widgets') }}
        </IonToggle>
      </IonItem>
    </IonList>
    <p v-if="widgetsSwitchedOff" class="text-space text-base font-semibold mt-1">
      {{ $t('Widgets are paused for now.') }}
    </p>
    <p class="text-space/60 text-base mt-1">
      {{ $t('Let Mini Apps show live updates on your Home screen. This feature is still being tested and may change.') }}
    </p>
  </div>
</template>

<style scoped>
ion-item {
  @apply text-lg font-semibold;
  --padding-start: 0;
  --padding-end: 0;
}
</style>
