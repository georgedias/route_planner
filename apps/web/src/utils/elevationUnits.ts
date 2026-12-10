export function formatElevation(value: number | null | undefined, unit: 'mi' | 'km'): string {
 if (value == null || !Number.isFinite(value)) return 'Unavailable'
 return `${Math.round(unit === 'mi' ? value / 0.3048 : value).toLocaleString()} ${unit === 'mi' ? 'ft' : 'm'}`
}
export function elevationStats(values: readonly (number|null)[]) {
 let min = Infinity, max = -Infinity, gain = 0, loss = 0, previous: number|null = null, count = 0
 for (const value of values) {
  if (value === null || !Number.isFinite(value)) { previous = null; continue }
  count++; min = Math.min(min,value); max = Math.max(max,value)
  if (previous !== null) { gain += Math.max(0,value-previous); loss += Math.max(0,previous-value) }
  previous = value
 }
 return {min:count?min:null,max:count?max:null,gain:count>1?gain:null,loss:count>1?loss:null}
}

// Cumulative great-circle distances in kilometers, matching the route distance model.
export function elevationDistances(points: readonly (readonly number[])[]): number[] {
 const distances: number[] = []
 let total = 0
 const rad = Math.PI / 180
 for (let i = 0; i < points.length; i++) {
  if (i) {
   const [a,b] = points[i-1], [c,d] = points[i]
   const h = Math.sin((d-b)*rad/2)**2 + Math.cos(b*rad)*Math.cos(d*rad)*Math.sin((c-a)*rad/2)**2
   total += 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))))
  }
  distances.push(total)
 }
 return distances
}
export function nearestElevationIndex(distances: readonly number[], target: number): number | null {
 if (!distances.length) return null
 let lo = 0, hi = distances.length - 1
 while (lo < hi) { const mid = Math.floor((lo+hi)/2); if (distances[mid] < target) lo = mid+1; else hi = mid }
 return lo > 0 && target-distances[lo-1] <= distances[lo]-target ? lo-1 : lo
}
