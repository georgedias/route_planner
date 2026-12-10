<script setup lang="ts">
const emit = defineEmits<{planner: []; settings: []}>()
</script>
<template>
    <main class="help-page">
      <section id="help-home" class="help-hero panel">
        <span class="section-label">ENDURANCE ROUTE PLANNER</span>
        <h1>Help &amp; User Guide</h1>
        <p>
          Learn how to build an endurance route plan, configure checkpoints, estimate ride timing,
          and prepare a printable checkpoint cheat sheet.
        </p>
        <div class="help-quick-links">
          <a href="#help-about">What it is (and isn't)</a>
          <a href="#help-getting-started">Getting started</a>
          <a href="#help-route-planning">Route planning</a>
          <a href="#help-checkpoints">Checkpoints</a>
          <a href="#help-speed-timing">Speed &amp; timing</a>
          <a href="#help-files">GPX / TCX files</a>
          <a href="#help-rwgps">Ride with GPS</a>
          <a href="#help-discovery">Rest Stop Discovery</a>
          <a href="#help-printing">Cheat sheet</a>
          <a href="#help-settings">Settings</a>
          <a href="#help-availability">Availability</a>
        </div>
      </section>

      <div class="help-content">
        <section id="help-about" class="help-section panel">
          <h2>What is the Endurance Route Planner?</h2>
          <p>
            The Endurance Route Planner is a route-planning and split-scheduling tool designed
            primarily for long-distance endurance cycling events, including randonneuring,
            brevets, gravel events, and other ultra-distance rides. Its purpose is to help riders
            and event planners build structured route plans and practical checkpoint cue sheets
            with distances, planned speeds, estimated arrival and departure times, and rest durations.
          </p>
          <p>
            The planner uses reactive calculations. When you change a route or checkpoint, move a
            split, adjust a segment speed, or change a planned rest duration, the related distances
            and schedule calculations update automatically. This makes it easier to compare pacing
            and rest strategies and see how changes affect the planned schedule and estimated finish time.
          </p>
          <h3>What it is designed to do</h3>
          <ul>
            <li>Organize an endurance route into manageable segments and checkpoints.</li>
            <li>Plan overall or segment-by-segment average speeds and planned stops.</li>
            <li>Calculate estimated checkpoint arrival and departure times and projected finish time.</li>
            <li>Help prepare a compact, printable checkpoint cue sheet for use during an event.</li>
          </ul>
          <h3>What it is not</h3>
          <ul>
            <li>It is not a turn-by-turn navigation system and does not provide live riding directions.</li>
            <li>It is not a live GPS tracker and does not monitor your actual position, speed, or progress during a ride.</li>
            <li>It is not an automatic road-routing service. It plans against the route geometry you create or import; changing the target distance does not automatically create or reroute a track.</li>
            <li>It does not guarantee actual arrival times. Estimates are based on the speeds, start time, distances, and stop durations entered into the plan. Weather, terrain, traffic, mechanical issues, and rider condition can all affect real-world results.</li>
          </ul>
          <p>
            Use a dedicated navigation device or application for on-the-road guidance, and treat
            this planner's timings as planning estimates rather than guarantees. Always verify
            your route and event requirements before riding.
          </p>
        </section>

        <section id="help-getting-started" class="help-section panel">
          <h2>1. Getting started</h2>
          <p>
            The Route Planner brings your route, checkpoints, estimated schedule, elevation profile,
            and ride summary together on one screen. You can start with the sample route or import
            a GPX or TCX file.
          </p>
          <ol>
            <li>Review or enter the route name, target distance, and time limit.</li>
            <li>Choose miles or kilometres and set the ride start date and time.</li>
            <li>Choose an overall average speed or plan a different speed for each segment.</li>
            <li>Add or edit checkpoints, then review the estimated schedule and route summary.</li>
          </ol>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-route-planning" class="help-section panel">
          <h2>2. Route planning and map</h2>
          <ul>
            <li><strong>Target distance</strong> is the distance you intend to plan for. It does not reshape or reroute the imported track. If the target differs from the track distance, review the distance mismatch before riding.</li>
            <li><strong>Map</strong> displays the route geometry and checkpoint locations. Click the route to open the new checkpoint editor at the selected distance. Choose Split, Rest Stop, or Aid Station. Clicking away from the route does not add a checkpoint. Clicking an existing checkpoint opens its editor.</li>
            <li><strong>Fit route</strong> recentres the map so the route and checkpoints are visible.</li>
            <li><strong>Elevation profile</strong> displays available elevation data and estimated total elevation gain. Some files do not contain elevation data.</li>
            <li><strong>Route summary</strong> shows route distance, elevation gain, riding time, stop time, elapsed time, and whether the plan meets its configured limits.</li>
          </ul>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-checkpoints" class="help-section panel">
          <h2>3. Checkpoints</h2>
          <p>Checkpoints define the places and distances used to calculate your schedule.</p>
          <ul>
            <li><strong>Split</strong> marks a point along the route and defaults to zero minutes of stop time.</li>
            <li><strong>Rest stop</strong> adds a planned stop and defaults to 15 minutes.</li>
            <li><strong>Aid Station (A)</strong> marks a supply or control stop and defaults to 15 minutes.</li>
            <li><strong>Finish</strong> marks the end of the plan and is tied to the target distance. It shows an estimated arrival, not a departure.</li>
          </ul>
          <h3>Adding checkpoints</h3>
          <ol>
            <li>Use Add split, Rest stop, or Aid Station in the checkpoint panel. The type is fixed, the name is prefilled, and the distance starts empty.</li>
            <li>Alternatively, click the route on the map. The distance is prefilled and the type defaults to Split, but you can select another type. Finish is not available for new checkpoints.</li>
            <li>Review the name, distance from the start, average speed for the preceding segment, and stop duration. Distance must be greater than zero, within the track and before Finish. Speed must be positive and stop duration cannot be negative.</li>
            <li>Changing the type of a map-created checkpoint updates default names and stop durations, while retaining customized values, distance and speed.</li>
            <li>Save the checkpoint. Validation errors appear in the dialog; correct them or cancel without adding a checkpoint.</li>
          </ol>
          <h3>Proximity warnings and replacement</h3>
          <p>When a new checkpoint is within the configured proximity threshold of an existing checkpoint, the planner displays a warning before saving.</p>
          <ul>
            <li><strong>Cancel:</strong> discard the proposed checkpoint and leave the existing plan unchanged.</li>
            <li><strong>Edit Location:</strong> return to the editor with the entered values preserved.</li>
            <li><strong>Replace Existing Checkpoint:</strong> replace a single conflicting non-Finish checkpoint with the proposed values. The checkpoint count and route geometry remain unchanged. Replacement is unavailable when multiple checkpoints conflict or when the conflict is Finish.</li>
          </ul>
          <p>
            Use the Edit control in the checkpoint list or table to change a checkpoint's name,
            type, distance, segment speed, and stop duration where applicable. The Finish distance
            follows the target distance. Checkpoint rows are ordered by their distance along the plan.
          </p>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-speed-timing" class="help-section panel">
          <h2>4. Speed and timing</h2>
          <ul>
            <li><strong>Overall speed</strong> applies one average riding speed across the route. Individual checkpoint speeds can be stored, but they do not control segment timing in overall speed mode.</li>
            <li><strong>Speed for each segment</strong> lets you enter a speed for each leg ending at a checkpoint. The calculated overall average updates from the segment riding times and planned stops.</li>
            <li><strong>Riding average</strong> reflects moving time. <strong>Elapsed average</strong> includes planned stop time.</li>
            <li>Estimated arrival and departure times use the ride start date/time, segment speeds, and planned checkpoint stops. Finish has an arrival time only.</li>
            <li>Choose a 12-hour or 24-hour clock display. Route distance and speed values are displayed using the selected miles or kilometres setting.</li>
          </ul>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-files" class="help-section panel">
          <h2>5. Importing and exporting routes</h2>
          <ul>
            <li><strong>Import</strong> accepts GPX and TCX route files. Track geometry and supported named waypoints are read from the file.</li>
            <li><strong>Export GPX</strong> downloads the current route with checkpoint waypoints. Planner-specific GPX extensions preserve supported checkpoint and planning details when the file is imported again into this application.</li>
            <li>Imported route geometry is preserved when you change the target distance; the application does not automatically reroute the track.</li>
          </ul>
          <p>For best results, use a route file that contains track points and, when available, elevation data.</p>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-rwgps" class="help-section panel">
          <h2>6. Ride with GPS — route library and direct import</h2>
          <p>Connect your Ride with GPS account to import routes into ERP. This requires a running, configured integration API. Your Ride with GPS password is entered only on the provider’s sign-in page.</p>
          <h3>Connect and browse your library</h3>
          <ol>
            <li>Open Ride with GPS from the application navigation and select Connect to Ride with GPS.</li>
            <li>Sign in and authorize access when prompted. You will return to ERP.</li>
            <li>Choose a Source: All routes combines Account and Pinned routes without duplicates; Account lists routes returned by the account endpoint; Pinned lists routes in your pinned collection.</li>
            <li>Choose Visibility: All accessible or one of the available classifications, such as Public or Members. Members routes require appropriate provider permissions.</li>
            <li>Enter a route name in the search field and submit the search. Review the matching route count, source and visibility labels. Use the page controls if more results are available.</li>
            <li>Select Import for the desired route.</li>
          </ol>
          <h3>Import a route from Explore using its URL or ID</h3>
          <ol>
            <li>Open Explore on the Ride with GPS website and find a route you want to ride.</li>
            <li>Open the route detail page and copy its standard HTTPS route URL (for example, https://ridewithgps.com/routes/123456), or copy the numeric route ID.</li>
            <li>Return to the connected Ride with GPS panel in ERP. Paste the URL or ID into the direct import field and select Import. You do not need to pin the route first.</li>
            <li>Review the imported track, distance, elevation and named waypoints. Adjust checkpoints and pacing as needed.</li>
          </ol>
          <p>Direct import accepts standard Ride with GPS route URLs or positive numeric route IDs. Short links, activity URLs and privacy-code-based access are not supported. The provider must authorize access to the route; a URL does not bypass membership or privacy restrictions.</p>
          <h3>Storage, disconnection and troubleshooting</h3>
          <ul>
            <li>Imported routes are stored in this browser, not uploaded to Ride with GPS or a hosted ERP account. Save important plans in My Routes or export GPX before replacing the active route.</li>
            <li>Disconnect clears the ERP integration session without deleting the imported route. Reconnect if authorization expires or is revoked.</li>
            <li>If the library is marked possibly incomplete, review the warning and retry later. Clear the search and select All routes and All accessible to broaden the results.</li>
            <li>If a route cannot be imported, check its URL or ID and your access permissions. A route must contain usable track geometry.</li>
            <li>ERP is import-only: it does not upload, edit, delete or synchronize routes back to Ride with GPS.</li>
          </ul>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-discovery" class="help-section panel">
          <h2>7. Rest Stop Discovery</h2>
          <p>With the API available, search along the route for convenience stores and supermarkets, fuel stations, cafés and restaurants, public toilets, and drinking-water points.</p>
          <ol>
            <li>Select the desired categories and search radius (500 m, 1 km, 2 km, or 5 km).</li>
            <li>Run the search and review results on the map and in the discovery panel.</li>
            <li>Select a result to add it as a Rest Stop. Its name and approximate distance along the route are prefilled. Review the speed and stop duration before saving.</li>
            <li>If a proximity warning appears, use the same cancellation, location editing, or replacement options described above.</li>
          </ol>
          <p>Discovery does not reroute the track. Route coordinates are sent to the configured Overpass service. OpenStreetMap data may be incomplete or outdated; distances from the route are straight-line estimates, not road detours. Verify access, opening hours, and supplies independently.</p>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-printing" class="help-section panel">
          <h2>8. Checkpoint cheat sheet</h2>
          <ol>
            <li>Select <strong>Print checkpoints</strong> above the Checkpoint Details table.</li>
            <li>All checkpoints are selected initially. Use the individual checkboxes or Select all checkpoints to choose what to print.</li>
            <li>Optionally include a sheet title and choose which information fields to show.</li>
            <li>Checkpoint names are off by default to keep the printed strips compact. Enable Include checkpoint name if you want them shown.</li>
            <li>Estimated Arrival and Acc Distance are selected by default, along with Estimated Departure. Finish strips automatically omit Estimated Departure.</li>
            <li>Select Print and use your browser's print dialog. The layout is designed for US Letter paper; check the print preview and scaling before printing.</li>
          </ol>
          <p>Printed distances and times follow the current route's unit and clock settings.</p>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-settings" class="help-section panel">
          <h2>9. Application settings</h2>
          <p>
            Settings control defaults used when creating or importing routes without overwriting the current route’s planning values. The checkpoint proximity threshold applies to new checkpoint creation.
          </p>
          <ul>
            <li>Default distance unit: miles or kilometres.</li>
            <li>Default average speed: the starting speed for a new route.</li>
            <li>Default speed planning method: one overall speed or speed for each segment.</li>
            <li>Default clock format: 12-hour or 24-hour.</li>
            <li>Checkpoint proximity threshold: controls how close a proposed checkpoint can be to an existing checkpoint before a warning appears.</li>
          </ul>
          <p>Use Restore defaults to return application preferences to their original values.</p>
          <a href="#help-home">Top</a>
        </section>

        <section id="help-availability" class="help-section panel">
          <h2>10. Current availability and planned features</h2>
          <ul>
            <li><strong>Local and hosted modes:</strong> the active route is automatically saved in this browser (IndexedDB, with a localStorage fallback). Refreshing or reopening the same browser profile and origin restores the working route. Use Load Demo route in the planner footer to explicitly replace it after confirmation. My Routes snapshots are independent of autosave.</li>
            <li><strong>GPX / TCX:</strong> route import is available; GPX export is available.</li>
            <li><strong>Ride with GPS:</strong> account and pinned route browsing, source and visibility filters, and direct import by route URL or ID are available when the secure integration API is configured. Restricted routes require provider authorization. Imported routes are saved locally in this browser; writing routes back to Ride with GPS is not supported.</li>
            <li><strong>My Routes:</strong> locally saved route library is available in this browser. Hosted route storage and transfers are planned.</li>
            <li><strong>Hosted mode:</strong> the API can run with or without the optional database. Ride with GPS and Rest Stop Discovery require the API and appropriate configuration. ERP account authentication and hosted route saving/loading are not implemented. Do not assume routes are being saved to a hosted account.</li>
            <li><strong>Places along route:</strong> Rest Stop Discovery is available when the API and Overpass service are reachable.</li>
          </ul>
          <a href="#help-home">Top</a>
        </section>
      </div>
      <div class="help-footer-actions">
        <button class="secondary-btn" @click="emit('planner')">Back to Route Planner</button>
        <button class="primary-btn" @click="emit('settings')">Open Settings</button>
      </div>
    </main>
</template>
<style scoped>
.help-page {
  width: min(1000px, calc(100% - 40px));
  margin: 28px auto 40px;
  padding-bottom: 24px;
}

.help-hero {
  padding: 28px;
  margin-bottom: 18px;
}

.help-hero h1 {
  margin: 8px 0;
  font-size: clamp(1.6rem, 3vw, 2.2rem);
}

.help-hero p {
  max-width: 720px;
  margin: 0;
  color: var(--muted, #9aa8b7);
  line-height: 1.6;
}

.help-quick-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 20px;
}

.help-quick-links a {
  display: inline-flex;
  padding: 7px 11px;
  border: 1px solid var(--border, #263748);
  border-radius: 999px;
  color: var(--text, inherit);
  text-decoration: none;
  font-size: 0.85rem;
}

.help-quick-links a:hover {
  border-color: var(--accent, #36c98b);
}

.help-content {
  display: grid;
  gap: 14px;
}

.help-section {
  padding: 22px 26px;
  scroll-margin-top: 20px;
}

.help-section h2 {
  margin: 0 0 12px;
  font-size: 1.12rem;
}

.help-section p,
.help-section li {
  color: var(--muted, #9aa8b7);
  line-height: 1.65;
}

.help-section p {
  margin: 8px 0;
}

.help-section ul,
.help-section ol {
  display: grid;
  gap: 7px;
  margin: 10px 0;
  padding-left: 22px;
}

.help-section strong {
  color: var(--text, #e8eef5);
}

.help-footer-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 18px;
}
@media (max-width: 560px) { .help-page { width: calc(100% - 24px); margin: 16px auto; } .help-hero, .help-section { padding: 16px; } .help-footer-actions { flex-wrap: wrap; } }
</style>
