import type { RoutePlan } from '../types/route'
import type { ModificationDraft } from './routeModificationDraft'
import type { CalculationResult } from './routeCalculation'
import { reconcileRouteModification } from './routeReconciliation'
import { isActiveRoute } from './persistence/activeRoutePersistence'

export interface RouteUndo { before: string; after: string }
export function prepareRouteApplication(route: RoutePlan, draft: ModificationDraft, result: CalculationResult) {
  if (result.providerKind !== 'production') throw new Error('Production routing is required to apply a modification.')
  if (!isActiveRoute(route)) throw new Error('Invalid active route.')
  const reconciled = reconcileRouteModification(route, draft, result)
  if (!isActiveRoute(reconciled.candidate)) throw new Error('Invalid candidate route.')
  const after = JSON.stringify(reconciled.candidate)
  return { route: JSON.parse(after) as RoutePlan, undo: { before: reconciled.before, after } }
}
export function prepareRouteUndo(route: RoutePlan, undo: RouteUndo): RoutePlan {
  if (JSON.stringify(route) !== undo.after) throw new Error('The route changed after application; undo is unavailable.')
  const original: unknown = JSON.parse(undo.before)
  if (!isActiveRoute(original)) throw new Error('Invalid undo snapshot.')
  return original
}
