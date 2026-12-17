export interface CustomDestination { longitude: number; latitude: number }
export function mapDestination(longitude: number, latitude: number): CustomDestination | null {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(latitude) > 90) return null
  // MapLibre can report longitude in a repeated world copy.
  return { longitude: longitude >= -180 && longitude <= 180 ? longitude : ((longitude + 180) % 360 + 360) % 360 - 180, latitude }
}
export function destinationFields(previous: { longitude: string; latitude: string }, selected: CustomDestination) {
  const valid = mapDestination(selected.longitude, selected.latitude)
  if (!valid || valid.longitude !== selected.longitude) throw new Error('Invalid selected destination.')
  return {
    longitude: previous.longitude.trim() && Number(previous.longitude) === selected.longitude ? previous.longitude : String(selected.longitude),
    latitude: previous.latitude.trim() && Number(previous.latitude) === selected.latitude ? previous.latitude : String(selected.latitude),
  }
}
