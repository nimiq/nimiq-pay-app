import { registerPlugin } from '@capacitor/core'

export const StatusBarColor = registerPlugin<{ setColor: (options: { color: string }) => Promise<void> }>('StatusBarColor')
