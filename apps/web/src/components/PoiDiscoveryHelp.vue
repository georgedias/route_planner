<script setup lang="ts">
/** Shared, read-only discovery help. Native modal top layer keeps the dialog
 * outside sidebar clipping and makes the rest of the application inert. */
import { nextTick, ref } from 'vue'

const dialog = ref<HTMLDialogElement | null>(null)
const title = ref<HTMLHeadingElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const body = ref<HTMLElement | null>(null)
const expanded = ref(false)

function openHelp() {
  const panel = dialog.value
  if (!panel || panel.open) return
  panel.showModal()
  expanded.value = true
  if (body.value) body.value.scrollTop = 0
  title.value?.focus({ preventScroll: true })
}
function closeHelp() {
  if (dialog.value?.open) dialog.value.close()
}
function onClosed() {
  expanded.value = false
  void nextTick(() => trigger.value?.focus({ preventScroll: true }))
}
</script>

<template>
  <button ref="trigger" type="button" class="poi-help-icon"
    title="Help: Point of interest discovery" aria-label="Help: Point of interest discovery"
    aria-haspopup="dialog" aria-controls="poi-discovery-help" :aria-expanded="expanded"
    @click="openHelp">?</button>
  <Teleport to="body">
    <dialog ref="dialog" id="poi-discovery-help" class="poi-help-dialog"
      aria-labelledby="poi-help-title" @cancel.prevent="closeHelp" @close="onClosed">
      <header class="poi-help-header">
        <div>
          <h2 ref="title" id="poi-help-title" tabindex="-1">Point of interest discovery — Help</h2>
          <p>Find potential rest stops, services and facilities near your ride.</p>
        </div>
        <button type="button" class="modal-close" aria-label="Close POI discovery help" @click="closeHelp">×</button>
      </header>
      <div ref="body" class="poi-help-body">
        <h3>How to discover points of interest</h3>
        <div class="poi-help-modes">
          <section class="poi-help-card">
            <h4>Traditional Rest Stops</h4>
            <ol>
              <li>Import a route and choose Traditional Rest Stops.</li>
              <li>Choose a radius: 0.50, 1.00, 2.00 or 5.00 km (0.31, 0.62, 1.24 or 3.11 mi). Labels follow your selected distance units; the physical radius stays the same.</li>
              <li>Select categories: convenience stores and supermarkets, gas stations, cafés and restaurants, public restrooms or drinking water.</li>
              <li>Select Find places along route. ERP searches a sampled representation of the entire route.</li>
              <li>Review results and explicitly choose Add as Rest Stop or a route modification action.</li>
            </ol>
          </section>
          <section class="poi-help-card">
            <h4>Enhanced POI Discovery</h4>
            <ol>
              <li>Choose a preset or individual facility types. The enhanced Traditional Rest Stops preset includes resupply stores, fuel and drinking water; it is distinct from the legacy mode.</li>
              <li>Choose a search radius. Distance units change the display, not the physical radius.</li>
              <li>Choose Entire route, Between checkpoints, or Around selected checkpoints (searched independently).</li>
              <li>Select Search POIs. Filter the results, show facility names or select Show on map.</li>
              <li>Use route editing controls explicitly to plan a stop or detour.</li>
            </ol>
          </section>
        </div>
        <section>
          <h3>Understanding results</h3>
          <dl class="poi-help-statuses">
            <div><dt class="good">Complete</dt><dd>All requested enhanced search sections completed. A completed search does not guarantee that every existing facility has been identified. An empty result means no matching mapped places were returned, not that no facilities exist.</dd></div>
            <div><dt class="caution">Partial</dt><dd>Some areas or results could not be returned. Try a shorter route interval, fewer checkpoints, fewer types or a smaller radius.</dd></div>
            <div><dt class="caution">Unavailable or failed</dt><dd>Search coverage, service availability, data freshness or response verification may prevent a search. Try a smaller area or wait before retrying.</dd></div>
          </dl>
          <p>The legacy mode reports found places or an empty/error message. Enhanced search sections are geographic subdivisions, not numbers of providers.</p>
        </section>
        <section class="poi-help-card coverage-note">
          <h3>ℹ️️ Worldwide discovery and data coverage</h3>
          <h4>🌐 Worldwide discovery</h4>
          <p>ERP is designed to support route planning worldwide. Enhanced POI Discovery automatically selects an approved provider that covers your selected route or search area, including the search radius. Riders do not need to configure providers or geographic regions. Selection depends on where your ride takes place, not where you live or which map is displayed.</p>
          <h4>🔄 Automatic provider selection</h4>
          <p>When a qualified provider is unavailable, ERP may automatically use an alternate provider covering the requested area, subject to availability, data freshness and search limits. Some areas may not have a qualified alternate. Traditional Rest Stops uses its existing discovery service without rider configuration.</p>
          <h4>🏢 Facility availability</h4>
          <p>Both modes currently use OpenStreetMap data. Results depend on geographic coverage, completeness, classification and freshness. A facility visible in another mapping application may not be available through ERP's current discovery providers. Alternate Overpass servers may use the same underlying data, so changing servers does not guarantee more facilities.</p>
          <h4>📌 Missing facilities</h4>
          <p>If a known facility is not discovered, manually specify its location using Modify Route and custom coordinates or select the destination on the map.</p>
        </section>
        <section>
          <h3>Search limits and planning considerations</h3>
          <ul>
            <li><strong>Traditional:</strong> The route is sampled to a maximum of 250 query coordinates; fine details may be lost on long routes.</li>
            <li><strong>Enhanced:</strong> Up to 20,000 route points and 5,000 km; up to four provider attempts per search (including retries and alternate providers); up to 500 returned candidates. Long routes may require shorter searches. Polar and date-line-crossing scopes are not currently supported.</li>
            <li>Searches may be rate limited, time out or return cached results. Only the applicable route geometry and search criteria are sent to the search service.</li>
            <li>The geographic radius is not the distance you would ride to a facility. Mapped centers may not be entrances. Verify location, opening hours, access and riding suitability independently.</li>
            <li>Discovery and map selection do not change your route. Only explicitly designated planned stops participate in Auto Compute.</li>
          </ul>
        </section>
      </div>
      <footer class="poi-help-footer">
        <button type="button" class="primary-btn" @click="closeHelp">Close</button>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.poi-help-icon{display:inline-grid;place-items:center;flex:none;width:24px;height:24px;padding:0;border:1px solid #6485a4;border-radius:50%;color:#dcecff;background:#20374b;cursor:pointer;font-size:14px;font-weight:700}
.poi-help-icon:hover,.poi-help-icon[aria-expanded=true]{border-color:#51b8ff;background:#304d65}
.poi-help-icon:focus-visible,.poi-help-dialog button:focus-visible{outline:2px solid #51b8ff;outline-offset:2px}
.poi-help-dialog{position:fixed;inset:0;margin:auto;width:min(880px,calc(100% - 32px));max-width:none;max-height:calc(100vh - 40px);max-height:calc(100dvh - 40px);padding:0;border:1px solid #45627d;border-radius:12px;background:#172535;color:#e8eef6;box-shadow:0 20px 70px #0009;overflow:hidden}
.poi-help-dialog[open]{display:flex;flex-direction:column}
.poi-help-dialog::backdrop{background:#07101bd1}
.poi-help-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:20px 24px 16px;border-bottom:1px solid #344b63;flex:none}
.poi-help-header h2{font-size:21px;line-height:1.25;margin:0;color:#f1f6fb}
.poi-help-header h2:focus{outline:none}
.poi-help-header p{margin:6px 0 0;color:#aac0d6;font-size:13px}
.poi-help-header button{flex:none}
.poi-help-body{min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:18px 24px;display:grid;gap:16px;font-size:13px;line-height:1.55;color:#d3e1ee}
.poi-help-body h3{font-size:15px;color:#f0f5fb;margin:0 0 8px}
.poi-help-body h4{font-size:14px;margin:0 0 8px;color:#eaf2fa}
.poi-help-body p{margin:6px 0}
.poi-help-body p:last-child{margin-bottom:0}
.poi-help-body ol,.poi-help-body ul{padding-left:19px;margin:0}
.poi-help-body li+li{margin-top:5px}
.poi-help-modes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:-8px}
.poi-help-card{background:#122131;border:1px solid #3c5268;border-radius:8px;padding:12px}
.poi-help-statuses{margin:0;display:grid;gap:6px}
.poi-help-statuses>div{display:grid;grid-template-columns:140px 1fr;gap:8px}
.poi-help-statuses dt{font-weight:700}
.poi-help-statuses dd{margin:0}
.poi-help-statuses .good{color:#70d69b}
.poi-help-statuses .caution{color:#e9ba73}
.coverage-note{border-color:#547d9e}
.coverage-note h4:not(:first-child){margin:12px 0 4px}
.poi-help-footer{display:flex;justify-content:flex-end;border-top:1px solid #344b63;padding:12px 24px;flex:none;background:#172535}
.poi-help-footer button{min-width:92px}
@media(max-width:640px){
  .poi-help-dialog{width:calc(100% - 20px);max-height:calc(100dvh - 20px)}
  .poi-help-header{padding:15px}
  .poi-help-header h2{font-size:17px}
  .poi-help-body{padding:14px;gap:12px}
  .poi-help-modes,.poi-help-statuses>div{grid-template-columns:1fr}
  .poi-help-statuses>div{gap:2px}
  .poi-help-footer{padding:10px 14px}
}
</style>
