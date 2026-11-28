import '@nimiq/mini-app-sdk'

declare module '@nimiq/mini-app-sdk' {
  interface NimiqPayHostContext {
    readonly widgets?: {
      readonly version: number
      add: (id: string) => Promise<boolean>
      update: (id: string, state: Record<string, unknown> | null) => Promise<boolean>
      remove: (id: string) => Promise<boolean>
      list: () => Promise<string[]>
      setToken: (id: string, token: string | null) => Promise<boolean>
    }
  }
}

export {}
