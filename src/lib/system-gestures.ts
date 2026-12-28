import { registerPlugin } from '@capacitor/core'

interface Rect { left: number, top: number, right: number, bottom: number }

export const SystemGestures = registerPlugin<{ setExclusionRects: (options: { rects: Rect[] }) => Promise<void> }>('SystemGestures')
