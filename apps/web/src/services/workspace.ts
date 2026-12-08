import { API_BASE_URL } from '../config/runtimeMode'
import { createRwgpsClient } from './rideWithGpsClient'
export interface WorkspaceAccount { id: string; name: string }
export async function resolveWorkspace(): Promise<WorkspaceAccount | null> {
  const request = createRwgpsClient(API_BASE_URL, () => {})
  const {account} = await request<{account: WorkspaceAccount | null}>('/identity')
  if (account === null) return null
  if (!account || !/^[1-9][0-9]*$/.test(account.id) || typeof account.name !== 'string') throw new Error('Invalid account identity.')
  return account
}
