import type { HubState } from '../../shared/protocol'

export interface NotchApi {
  getState: () => Promise<HubState>
  rotatePin: () => Promise<HubState>
  disconnect: () => Promise<HubState>
  addFiles: (paths: string[]) => Promise<HubState>
  copyClipboard: (id: string) => Promise<HubState>
  pushClipboard: (id?: string) => Promise<HubState>
  control: (kind: 'media' | 'power', action: string) => Promise<HubState>
  setInternet: (enabled: boolean) => Promise<HubState>
  saveAi: (next: { endpoint?: string; apiKey?: string; model?: string }) => Promise<HubState>
  runTask: (text: string) => Promise<HubState>
  stopTask: () => Promise<HubState>
  setOpenAtLogin: (enabled: boolean) => Promise<HubState>
  checkUpdate: () => Promise<HubState>
  setExpanded: (expanded: boolean) => Promise<boolean>
  quit: () => Promise<void>
  pathForFile: (file: File) => string
  onState: (listener: (state: HubState) => void) => () => void
  onOpenTab: (listener: (tab: string) => void) => () => void
}

declare global {
  interface Window {
    notch: NotchApi
  }
}
