import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { HubState } from '../shared/protocol'

const api = {
  getState: (): Promise<HubState> => ipcRenderer.invoke('hub:getState'),
  rotatePin: (): Promise<HubState> => ipcRenderer.invoke('hub:rotatePin'),
  disconnect: (): Promise<HubState> => ipcRenderer.invoke('hub:disconnect'),
  addFiles: (paths: string[]): Promise<HubState> => ipcRenderer.invoke('hub:addFiles', paths),
  copyClipboard: (id: string): Promise<HubState> => ipcRenderer.invoke('hub:copyClipboard', id),
  pushClipboard: (id?: string): Promise<HubState> => ipcRenderer.invoke('hub:pushClipboard', id),
  control: (kind: 'media' | 'power', action: string): Promise<HubState> =>
    ipcRenderer.invoke('hub:control', kind, action),
  setInternet: (enabled: boolean): Promise<HubState> => ipcRenderer.invoke('hub:setInternet', enabled),
  saveAi: (next: { endpoint?: string; apiKey?: string; model?: string }): Promise<HubState> =>
    ipcRenderer.invoke('hub:saveAi', next),
  runTask: (text: string): Promise<HubState> => ipcRenderer.invoke('hub:runTask', text),
  stopTask: (): Promise<HubState> => ipcRenderer.invoke('hub:stopTask'),
  setOpenAtLogin: (enabled: boolean): Promise<HubState> => ipcRenderer.invoke('hub:setOpenAtLogin', enabled),
  checkUpdate: (): Promise<HubState> => ipcRenderer.invoke('hub:checkUpdate'),
  setExpanded: (expanded: boolean): Promise<boolean> => ipcRenderer.invoke('hub:setExpanded', expanded),
  quit: (): Promise<void> => ipcRenderer.invoke('hub:quit'),
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  onState: (listener: (state: HubState) => void): (() => void) => {
    const wrapped = (_event: unknown, state: HubState) => listener(state)
    ipcRenderer.on('hub:state', wrapped)
    return () => ipcRenderer.removeListener('hub:state', wrapped)
  },
  onOpenTab: (listener: (tab: string) => void): (() => void) => {
    const wrapped = (_event: unknown, tab: string) => listener(tab)
    ipcRenderer.on('hub:openTab', wrapped)
    return () => ipcRenderer.removeListener('hub:openTab', wrapped)
  }
}

contextBridge.exposeInMainWorld('notch', api)

export type NotchApi = typeof api
