import type { TeamAction } from './team'
import type { Board } from './model'
import type { FactoryAction } from './factory'
import type { LabAction } from './lab'

export type Change =
  | { area: 'factory'; action: FactoryAction }
  | { area: 'lab'; action: LabAction }
  | { area: 'team'; action: TeamAction }
  | { area: 'settings'; site: string }
export type Target = { id: string; name: string; path: string; branch: string | null }
export type Preview = { token: string; agent: string; target: Target; prompt: string }
export type Result = { board: Board; focus: string }
export const agents = ['codex', 'claude', 'gemini', 'dsh']

declare module 'orca' {
  interface PluginRequests {
    'desk.features': { output: { dispatch: boolean } }
    'desk.read': { input: { demo: boolean }; output: Board }
    'desk.write': { input: { demo: boolean; revision: number; change: Change }; output: Result }
    'desk.resetExample': { input: { revision: number }; output: Board }
    'dispatch.targets': { output: { targets: Target[]; truncated: boolean } }
    'dispatch.preview': {
      input: { demo: boolean; id: string; revision: number; agent: string; workspaceId: string }
      output: Preview
    }
    'dispatch.confirm': { input: { token: string; confirmed: boolean }; output: Result }
  }
  interface PluginPanelEvents {
    'desk.changed': { demo: boolean; revision: number }
  }
}
