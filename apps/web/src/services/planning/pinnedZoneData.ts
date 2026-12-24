import source from './ianaRules2026f.json' with { type: 'json' }

/** Bundled IANA TZif offset transitions; no host Intl dependency. */
export const PINNED_RULES_VERSION = 'iana-tzdb-2026f:2000-2099-v1'
export const PINNED_START_MS = source.startEpochSec * 1000
export const PINNED_END_MS = source.endEpochSec * 1000
const names: Readonly<Record<string,number>> = Object.freeze(source.zones)
const tables = Object.freeze(source.rules.map(values=>Object.freeze(values)))
export const validPinnedZone = (id: unknown): id is string =>
  typeof id==='string' && Object.hasOwn(names,id)
export const supportedPinnedInstant = (ms:number):boolean =>
  Number.isSafeInteger(ms) && ms>=PINNED_START_MS && ms<PINNED_END_MS
export function pinnedTable(zoneId:string):readonly number[]|null {
  return validPinnedZone(zoneId)?tables[names[zoneId]]:null
}
export const pinnedZoneNames = ():readonly string[] => Object.freeze(Object.keys(names))
