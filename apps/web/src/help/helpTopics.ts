export interface HelpBlock { kind: 'p' | 'h3' | 'ul' | 'ol'; items: string[] }
export interface HelpTopic { id: string; title: string; category: string; keywords: string[]; summary: string; blocks: HelpBlock[] }
export const helpTopics: HelpTopic[] = [
  {
    "id": "help-about",
    "title": "What is the Endurance Route Planner?",
    "category": "Getting started",
    "keywords": [
      "overview",
      "purpose",
      "navigation"
    ],
    "summary": "The Endurance Route Planner is a route-planning and split-scheduling tool designed primarily for long-distance endurance cycling events, including randonneuring, brevets, gravel events, and other ultra-distance rides. Its purpose is to help riders and event planners build structured route plans and practical checkpoint cue sheets with distances, planned speeds, estimated arrival and departure times, and rest durations.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "The Endurance Route Planner is a route-planning and split-scheduling tool designed primarily for long-distance endurance cycling events, including randonneuring, brevets, gravel events, and other ultra-distance rides. Its purpose is to help riders and event planners build structured route plans and practical checkpoint cue sheets with distances, planned speeds, estimated arrival and departure times, and rest durations."
        ]
      },
      {
        "kind": "p",
        "items": [
          "The planner uses reactive calculations. When you change a route or checkpoint, move a split, adjust a segment speed, or change a planned rest duration, the related distances and schedule calculations update automatically. This makes it easier to compare pacing and rest strategies and see how changes affect the planned schedule and estimated finish time."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "What it is designed to do"
        ]
      },
      {
        "kind": "ul",
        "items": [
          "Organize an endurance route into manageable segments and checkpoints.",
          "Plan overall or segment-by-segment average speeds and planned stops.",
          "Calculate estimated checkpoint arrival and departure times and projected finish time.",
          "Help prepare a compact, printable checkpoint cue sheet for use during an event."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "What it is not"
        ]
      },
      {
        "kind": "ul",
        "items": [
          "It is not a turn-by-turn navigation system and does not provide live riding directions.",
          "It is not a live GPS tracker and does not monitor your actual position, speed, or progress during a ride.",
          "It is not a full route-generation service. Modify Route can calculate localized cycling detours when production routing is configured; changing the target distance alone never reroutes a track.",
          "It does not guarantee actual arrival times. Estimates are based on the speeds, start time, distances, and stop durations entered into the plan. Weather, terrain, traffic, mechanical issues, and rider condition can all affect real-world results."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Use a dedicated navigation device or application for on-the-road guidance, and treat this planner's timings as planning estimates rather than guarantees. Always verify your route and event requirements before riding."
        ]
      }
    ]
  },
  {
    "id": "help-getting-started",
    "title": "Getting started",
    "category": "Getting started",
    "keywords": [
      "demo",
      "start",
      "setup"
    ],
    "summary": "The Route Planner brings your route, checkpoints, estimated schedule, elevation profile, and ride summary together on one screen. You can start with the sample route or import a GPX or TCX file.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "The Route Planner brings your route, checkpoints, estimated schedule, elevation profile, and ride summary together on one screen. You can start with the sample route or import a GPX or TCX file."
        ]
      },
      {
        "kind": "ol",
        "items": [
          "Review or enter the route name, target distance, and time limit.",
          "Choose miles or kilometres and set the ride start date and time.",
          "Choose an overall average speed or plan a different speed for each segment.",
          "Add or edit checkpoints, then review the estimated schedule and route summary."
        ]
      }
    ]
  },
  {
    "id": "help-route-planning",
    "title": "Route planning and map",
    "category": "Ride planning",
    "keywords": [
      "map",
      "target",
      "distance",
      "elevation",
      "gain",
      "loss",
      "gradient"
    ],
    "summary": "Target distance is the distance you intend to plan for. It does not reshape or reroute the imported track. If the target differs from the track distance, review the distance mismatch before riding.",
    "blocks": [
      {
        "kind": "ul",
        "items": [
          "Target distance is the distance you intend to plan for. It does not reshape or reroute the imported track. If the target differs from the track distance, review the distance mismatch before riding.",
          "Map displays the route geometry and checkpoint locations. Click the route to open the new checkpoint editor at the selected distance. Choose Split, Rest Stop, or Aid Station. Clicking away from the route does not add a checkpoint. Clicking an existing checkpoint opens its editor.",
          "Fit route recentres the map so the route and checkpoints are visible.",
          "Elevation profile shows gain, loss, minimum and maximum elevation even when collapsed. Expand the profile to inspect points; missing elevations make gain and loss partial estimates. Miles use feet and kilometres use metres.",
          "Route summary shows route distance, elevation gain, riding time, stop time, elapsed time, and whether the plan meets its configured limits."
        ]
      }
    ]
  },
  {
    "id": "help-checkpoints",
    "title": "Checkpoints",
    "category": "Ride planning",
    "keywords": [
      "split",
      "aid",
      "station",
      "rest",
      "stop",
      "finish",
      "proximity",
      "replace"
    ],
    "summary": "Checkpoints define the places and distances used to calculate your schedule.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Checkpoints define the places and distances used to calculate your schedule."
        ]
      },
      {
        "kind": "ul",
        "items": [
          "Split marks a point along the route and defaults to zero minutes of stop time.",
          "Rest stop adds a planned stop and defaults to 15 minutes.",
          "Aid Station (A) marks a supply or control stop and defaults to 15 minutes.",
          "Finish marks the end of the plan and is tied to the target distance. It shows an estimated arrival, not a departure."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Adding checkpoints"
        ]
      },
      {
        "kind": "ol",
        "items": [
          "Use Add split, Rest stop, or Aid Station in the checkpoint panel. The type is fixed, the name is prefilled, and the distance starts empty.",
          "Alternatively, click the route on the map. The distance is prefilled and the type defaults to Split, but you can select another type. Finish is not available for new checkpoints.",
          "Review the name, distance from the start, average speed for the preceding segment, and stop duration. Distance must be greater than zero, within the track and before Finish. Speed must be positive and stop duration cannot be negative.",
          "Changing the type of a map-created checkpoint updates default names and stop durations, while retaining customized values, distance and speed.",
          "Save the checkpoint. Validation errors appear in the dialog; correct them or cancel without adding a checkpoint."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Proximity warnings and replacement"
        ]
      },
      {
        "kind": "p",
        "items": [
          "When a new checkpoint is within the configured proximity threshold of an existing checkpoint, the planner displays a warning before saving."
        ]
      },
      {
        "kind": "ul",
        "items": [
          "Cancel: discard the proposed checkpoint and leave the existing plan unchanged.",
          "Edit Location: return to the editor with the entered values preserved.",
          "Replace Existing Checkpoint: replace a single conflicting non-Finish checkpoint with the proposed values. The checkpoint count and route geometry remain unchanged. Replacement is unavailable when multiple checkpoints conflict or when the conflict is Finish."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Use the Edit control in the checkpoint list or table to change a checkpoint's name, type, distance, segment speed, and stop duration where applicable. The Finish distance follows the target distance. Checkpoint rows are ordered by their distance along the plan."
        ]
      },
      {
        "kind": "p",
        "items": [
          "The individual checkpoint cards are collapsed by default. Select Show checkpoint list to edit or delete individual checkpoints; Finish cannot be deleted. The Add controls remain available and the expanded/collapsed preference is remembered."
        ]
      }
    ]
  },
  {
    "id": "help-speed-timing",
    "title": "Speed and timing",
    "category": "Ride planning",
    "keywords": [
      "pace",
      "schedule",
      "arrival",
      "departure",
      "clock"
    ],
    "summary": "Overall speed applies one average riding speed across the route. Individual checkpoint speeds can be stored, but they do not control segment timing in overall speed mode.",
    "blocks": [
      {
        "kind": "ul",
        "items": [
          "Overall speed applies one average riding speed across the route. Individual checkpoint speeds can be stored, but they do not control segment timing in overall speed mode.",
          "Speed for each segment lets you enter a speed for each leg ending at a checkpoint. The calculated overall average updates from the segment riding times and planned stops.",
          "Riding average reflects moving time. Elapsed average includes planned stop time.",
          "Estimated arrival and departure times use the ride start date/time, segment speeds, and planned checkpoint stops. Finish has an arrival time only.",
          "Choose a 12-hour or 24-hour clock display. Route distance and speed values are displayed using the selected miles or kilometres setting."
        ]
      }
    ]
  },
  {
    "id": "help-auto-compute",
    "title": "Auto Compute: pacing and time objectives",
    "category": "Ride planning",
    "keywords": [
      "optimization",
      "balanced",
      "speed only",
      "rest only",
      "assess",
      "buffer",
      "constraints",
      "nighttime",
      "sunrise",
      "sunset",
      "elevation",
      "locks",
      "waiting"
    ],
    "summary": "Evaluate the full GPS route against your time limit and desired finish buffer. Configure pacing, nighttime and checkpoint constraints, then compare the proposed plan before applying.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Auto Compute evaluates the full imported or modified GPS track, not an independently configured target distance. Review any mismatch before computing. Changing the target distance alone does not modify the track."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Choose a strategy"
        ]
      },
      {
        "kind": "ul",
        "items": [
          "Balanced speed and rest adjusts both while minimizing deviations from preferences.",
          "Speed only adjusts moving speeds and retains existing stop durations.",
          "Rest only adjusts eligible stops and retains existing nominal speeds.",
          "Assess existing plan evaluates the current plan without applying changes."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Configure constraints"
        ]
      },
      {
        "kind": "p",
        "items": [
          "Minimum, preferred and maximum moving speeds apply to riding segments. Rest limits apply to each eligible rest stop or aid station individually. Split and Finish stop durations are fixed. Eligible adjustable rests are allocated proportionally to preferred durations by default. Locks preserve the specified values; conflicting bounds must be corrected."
        ]
      },
      {
        "kind": "p",
        "items": [
          "The start date and time come from Route configuration. The default start zone is the device time zone; use the route start location or choose the correct zone for the ride. Resolve ambiguous DST times explicitly. Automatic sunset/sunrise is the default; fixed local night times or disabled nighttime limits are optional. Night speed limits apply during nighttime riding, including transitions along the route. The pinned geographic and clock data are separate from the map provider."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Elevation-aware pacing adjusts preferred moving speed using local terrain grades and configured factors. Hard speed limits still apply. Minimum coverage is the fraction of distance with usable elevation data; missing spans are not interpolated. Insufficient coverage can block computation."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Select each checkpoint in turn and configure only the locks, latest arrival, earliest departure or latest departure constraints you need. Waiting is separate from rest and only allowed under modeled constraints."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Validate and calculate"
        ]
      },
      {
        "kind": "p",
        "items": [
          "Select Validate configuration and review the warnings. Calculate runs a bounded search in a background worker and does not change the active route. Compare actual distance, moving, stopped and waiting time, estimated completion, remaining time and desired finish buffer. A time limit can be met while the desired buffer is missed."
        ]
      },
      {
        "kind": "p",
        "items": [
          "The lower bound is a time no modeled schedule can beat; a verified upper bound is a schedule ERP found, not necessarily the fastest possible. If feasibility is not established, ERP has not verified a candidate meeting the objectives; it has not proven impossibility. A timed-out, stale, unverified, assess-only or objective-missing result cannot be applied."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Select Apply only for a verified plan meeting both objectives. Confirm switching to per-segment speed mode if prompted. Use My Routes to update a saved library copy. Undo Auto Compute above Checkpoint details restores the previous pacing plan once during the session; later edits or reload can invalidate it."
        ]
      }
    ]
  },
  {
    "id": "help-files",
    "title": "Importing and exporting routes",
    "category": "Route management",
    "keywords": [
      "gpx",
      "tcx",
      "import",
      "export",
      "garmin",
      "backup"
    ],
    "summary": "For best results, use a route file that contains track points and, when available, elevation data.",
    "blocks": [
      {
        "kind": "ul",
        "items": [
          "Import accepts GPX and TCX route files. Track geometry and supported named waypoints are read from the file.",
          "Export GPX downloads the current route with checkpoint waypoints. Planner-specific GPX extensions preserve supported checkpoint and planning details when the file is imported again into this application.",
          "Imported route geometry is preserved when you change the target distance; the application does not automatically reroute the track."
        ]
      },
      {
        "kind": "p",
        "items": [
          "For best results, use a route file that contains track points and, when available, elevation data."
        ]
      },
      {
        "kind": "p",
        "items": [
          "GPX preserves supported checkpoint speeds, stop durations and route settings, not the full Auto Compute constraints or verified applied schedule. Use My Routes for saved route-specific Auto Compute configuration."
        ]
      }
    ]
  },
  {
    "id": "help-rwgps",
    "title": "Ride with GPS — route library and direct import",
    "category": "Route management",
    "keywords": [
      "rwgps",
      "oauth",
      "account",
      "pinned",
      "explore"
    ],
    "summary": "Connect your Ride with GPS account to import routes into ERP. This requires a running, configured integration API. Your Ride with GPS password is entered only on the provider’s sign-in page.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Connect your Ride with GPS account to import routes into ERP. This requires a running, configured integration API. Your Ride with GPS password is entered only on the provider’s sign-in page."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Connect and browse your library"
        ]
      },
      {
        "kind": "ol",
        "items": [
          "Open Ride with GPS from the application navigation and select Connect to Ride with GPS.",
          "Sign in and authorize access when prompted. You will return to ERP.",
          "Choose a Source: All routes combines Account and Pinned routes without duplicates; Account lists routes returned by the account endpoint; Pinned lists routes in your pinned collection.",
          "Choose Visibility: All accessible or one of the available classifications, such as Public or Members. Members routes require appropriate provider permissions.",
          "Enter a route name in the search field and submit the search. Choose 10, 25, 50 or 100 routes per page; Refresh retrieves a fresh library. Review the matching route count, source and visibility labels. Use the page controls if more results are available.",
          "Select Import for the desired route."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Import a route from Explore using its URL or ID"
        ]
      },
      {
        "kind": "ol",
        "items": [
          "Open Explore on the Ride with GPS website and find a route you want to ride.",
          "Open the route detail page and copy its standard HTTPS route URL (for example, https://ridewithgps.com/routes/123456), or copy the numeric route ID.",
          "Return to the connected Ride with GPS panel in ERP. Paste the URL or ID into the direct import field and select Import. You do not need to pin the route first.",
          "Review the imported track, distance, elevation and named waypoints. Adjust checkpoints and pacing as needed."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Direct import accepts standard Ride with GPS route URLs or positive numeric route IDs. Short links, activity URLs and privacy-code-based access are not supported. The provider must authorize access to the route; a URL does not bypass membership or privacy restrictions."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Storage, disconnection and troubleshooting"
        ]
      },
      {
        "kind": "ul",
        "items": [
          "Imported routes are stored in this browser, not uploaded to Ride with GPS or a hosted ERP account. Save important plans in My Routes or export GPX before replacing the active route.",
          "Disconnect clears the ERP integration session without deleting the imported route. Reconnect if authorization expires or is revoked.",
          "If the library is marked possibly incomplete, review the warning and retry later. Clear the search and select All routes and All accessible to broaden the results.",
          "If a route cannot be imported, check its URL or ID and your access permissions. A route must contain usable track geometry.",
          "ERP is import-only: it does not upload, edit, delete or synchronize routes back to Ride with GPS."
        ]
      }
    ]
  },
  {
    "id": "help-discovery",
    "title": "Point of interest discovery",
    "category": "Route management",
    "keywords": [
      "overpass",
      "osm",
      "amenities",
      "water",
      "fuel",
      "cafe",
      "traditional rest stops",
      "enhanced poi",
      "radius",
      "preset",
      "coverage",
      "partial",
      "fallback",
      "discovered place"
    ],
    "summary": "Find potential resupply, medical, accommodation, cycling, transport and general services near the route. Choose Traditional Rest Stops or Enhanced POI Discovery.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Find potential resupply, medical, accommodation, cycling, transport and general services near the route. Choose Traditional Rest Stops or Enhanced POI Discovery."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Traditional Rest Stops"
        ]
      },
      {
        "kind": "ol",
        "items": [
          "Choose Traditional Rest Stops, categories and a radius of 0.50, 1.00, 2.00 or 5.00 km; in miles these are 0.31, 0.62, 1.24 or 3.11 mi.",
          "Select Find places along route; ERP samples the entire route.",
          "Review results on the map. Use the explicit checkpoint or route modification actions to plan a stop."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Enhanced POI Discovery"
        ]
      },
      {
        "kind": "ul",
        "items": [
          "Choose a preset (Traditional Rest Stops, Endurance Cycling, Bikepacking, Emergency and Safety, Public Transportation, All Entities or Custom Selection) or select individual facility types across six categories. The enhanced Traditional preset includes discount, general and grocery stores as well as convenience stores, supermarkets, fuel and drinking water.",
          "Select the radius (0.25, 0.50, 1.00, 2.00 or 5.00 mi, or equivalent kilometres). Restoring defaults retains the legacy 1 km physical radius. Changing units does not change the radius.",
          "Choose Entire route, Between checkpoints or Around selected checkpoints. The last option searches each selected checkpoint independently. Select Search POIs, then review, filter or show results on the map."
        ]
      },
      {
        "kind": "h3",
        "items": [
          "Coverage and data limitations"
        ]
      },
      {
        "kind": "p",
        "items": [
          "Complete means all requested route sections were searched, not that every real-world facility was found. Partial indicates gaps or truncation; try a shorter interval, fewer checkpoints or types, or smaller radius. Unavailable or failed means coverage, freshness, provider or response verification prevented the search. Route sections are geographic subdivisions, not counts of search providers."
        ]
      },
      {
        "kind": "p",
        "items": [
          "ERP selects administrator-approved providers based on route geography, not device location or map tile provider. An alternate may cover a failed section, but it may use the same OpenStreetMap data. No guarantee of global coverage or current facilities. Limits include 20,000 route points, 5,000 km, four upstream attempts per enhanced search and 500 candidates; polar and date-line-crossing enhanced searches are unsupported."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Both modes transmit selected geometry to the API and configured services. Distances are geographic proximity, not riding distances. Independently verify access, opening hours and supplies. An unmapped or differently classified place may not appear; use Modify Route with a custom or map-selected destination."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Discovering or selecting a POI does not create a checkpoint or change route geometry. Only explicitly planned stops affect Auto Compute. Open the ? next to Point of interest discovery for more details."
        ]
      }
    ]
  },
  {
    "id": "help-poi-insertion",
    "title": "Add a planned stop at a discovered POI",
    "category": "Route modification",
    "keywords": [
      "add new stop",
      "insert",
      "out and back",
      "direct",
      "relocate",
      "occurrence",
      "preview",
      "apply"
    ],
    "summary": "Add a new checkpoint at a discovered place without having to relocate an existing checkpoint.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Select a discovered facility, then Add new stop. Review route passages if the route passes the place more than once. Choose a direct checkpoint if the location is within 1 metre of the route, or an out-and-back cycling detour returning to the same route occurrence."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Choose the checkpoint name, type and stop duration. Calculate and preview the result. Check the added riding distance, target distance, elevation limitations and provider warnings. A detour requires production cycling routing for Apply; test geometry is preview only."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Apply saves the new checkpoint and any verified geometry change. Cancel leaves the original route unchanged. Rest stops and aid stations can be adjusted by Auto Compute; Split and Finish stop durations remain fixed."
        ]
      },
      {
        "kind": "p",
        "items": [
          "For relocation instead, choose Modify existing checkpoint. The clicked POI is preselected; the destination selector also supports proximity filtering when choosing from discovered places."
        ]
      }
    ]
  },
  {
    "id": "help-printing",
    "title": "Checkpoint cheat sheet",
    "category": "Reference",
    "keywords": [
      "print",
      "cue",
      "sheet",
      "cheat",
      "sheet"
    ],
    "summary": "Printed distances and times follow the current route's unit and clock settings.",
    "blocks": [
      {
        "kind": "ol",
        "items": [
          "Select Print checkpoints above the Checkpoint Details table.",
          "All checkpoints are selected initially. Use the individual checkboxes or Select all checkpoints to choose what to print.",
          "Optionally include a sheet title and choose which information fields to show.",
          "Checkpoint names are off by default to keep the printed strips compact. Enable Include checkpoint name if you want them shown.",
          "Estimated Arrival and Acc Distance are selected by default, along with Estimated Departure. Finish strips automatically omit Estimated Departure.",
          "Select Print and use your browser's print dialog. The layout is designed for US Letter paper; check the print preview and scaling before printing."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Printed distances and times follow the current route's unit and clock settings."
        ]
      }
    ]
  },
  {
    "id": "help-settings",
    "title": "Application settings",
    "category": "Reference",
    "keywords": [
      "preferences",
      "defaults",
      "units"
    ],
    "summary": "Settings control defaults used when creating or importing routes without overwriting the current route’s planning values. The checkpoint proximity threshold applies to new checkpoint creation.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Settings control defaults used when creating or importing routes without overwriting the current route’s planning values. The checkpoint proximity threshold applies to new checkpoint creation."
        ]
      },
      {
        "kind": "ul",
        "items": [
          "Default distance unit: miles or kilometres.",
          "Default average speed: the starting speed for a new route.",
          "Default speed planning method: one overall speed or speed for each segment.",
          "Default clock format: 12-hour or 24-hour.",
          "Checkpoint proximity threshold: controls how close a proposed checkpoint can be to an existing checkpoint before a warning appears."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Use Restore defaults to return application preferences to their original values."
        ]
      }
    ]
  },
  {
    "id": "help-availability",
    "title": "Current availability and planned features",
    "category": "Storage and troubleshooting",
    "keywords": [
      "hosted",
      "local",
      "database",
      "availability"
    ],
    "summary": "Local and hosted modes: the active route is automatically saved in this browser (IndexedDB, with a localStorage fallback). Refreshing or reopening the same browser profile and origin restores the working route. Use Load Demo route in the planner footer to explicitly replace it after confirmation. My Routes snapshots are independent of autosave.",
    "blocks": [
      {
        "kind": "ul",
        "items": [
          "Local and hosted modes: the active route is automatically saved in this browser (IndexedDB, with a localStorage fallback). Refreshing or reopening the same browser profile and origin restores the working route. Use Load Demo route in the planner footer to explicitly replace it after confirmation. My Routes snapshots are independent of autosave.",
          "GPX / TCX: route import is available; GPX export is available.",
          "Ride with GPS: account and pinned route browsing, source and visibility filters, and direct import by route URL or ID are available when the secure integration API is configured. Restricted routes require provider authorization. Imported routes are saved locally in this browser; writing routes back to Ride with GPS is not supported.",
          "My Routes: locally saved route library is available in this browser. Hosted route storage and transfers are planned.",
          "Hosted mode: the API can run with or without the optional database. Ride with GPS and Rest Stop Discovery require the API and appropriate configuration. ERP account authentication and hosted route saving/loading are not implemented. Do not assume routes are being saved to a hosted account.",
          "Places along route: Traditional Rest Stops requires the API and reachable Overpass service. Enhanced POI Discovery also requires approved geographic provider coverage and can return partial results."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Auto Compute runs in your browser. Generated geographic assets support route-derived time zones and fixed-local nighttime pacing. It requires no configured POI or production routing provider."
        ]
      }
    ]
  },
  {
    "id": "help-modify",
    "title": "Route modification: out and back or localized reroute",
    "category": "Route modification",
    "keywords": [
      "detour",
      "diversion",
      "relocate",
      "checkpoint",
      "road",
      "routing",
      "spur"
    ],
    "summary": "Open Modify Route in the planner or select a discovered place on the map. Select an existing non-Finish checkpoint.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Open Modify Route in the planner or select a discovered place on the map. Select an existing non-Finish checkpoint."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Choose Discovered rest stop or Custom coordinates. Enter latitude and longitude or select a destination on the map."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Out and back returns to the same route occurrence. Localized reroute leaves at a departure anchor and rejoins farther along the route. Review recommended anchors and select the intended occurrence on overlapping or repeated tracks."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Geometry outside the modified segment is preserved. Review the destination and anchors before calculating."
        ]
      }
    ]
  },
  {
    "id": "help-preview",
    "title": "Calculate and preview a route modification",
    "category": "Route modification",
    "keywords": [
      "calculate",
      "preview",
      "cancel",
      "test",
      "geometry",
      "cycling",
      "apply"
    ],
    "summary": "Select Calculate cycling route when production routing is enabled. Otherwise Calculate test geometry is available for preview only; test geometry cannot be applied.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Select Calculate cycling route when production routing is enabled. Otherwise Calculate test geometry is available for preview only; test geometry cannot be applied."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Select Preview on map. Inspect the candidate geometry, affected original segment and markers using the visibility controls. Review distance changes, checkpoint reconciliation and provider warnings."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Use Edit modification to revise the proposal, Cancel calculation to stop a request, or Cancel preview to discard it. The active route remains unchanged until a successful Apply route modification."
        ]
      },
      {
        "kind": "p",
        "items": [
          "If the route or draft changes, recalculate before applying. Verify road access and safety independently."
        ]
      }
    ]
  },
  {
    "id": "help-undo",
    "title": "Applying and undoing route modifications",
    "category": "Route modification",
    "keywords": [
      "undo",
      "restore",
      "revert",
      "rollback",
      "previous",
      "route",
      "missing",
      "undo",
      "button",
      "amber",
      "button",
      "recovery"
    ],
    "summary": "Apply route modification requires a validated production route and successful persistence. Checkpoints retain their identities and planning attributes; affected distances and schedules are recalculated. A target matching the original track follows the new distance; an independent target is retained. Finish follows the target.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Apply route modification requires a validated production route and successful persistence. Checkpoints retain their identities and planning attributes; affected distances and schedules are recalculated. A target matching the original track follows the new distance; an independent target is retained. Finish follows the target."
        ]
      },
      {
        "kind": "p",
        "items": [
          "After Apply, the amber Undo route modification button appears below the map and above Elevation profile. Its brief highlight respects reduced-motion preferences. Select it to restore the previous geometry, checkpoints and planning settings."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Undo is single-level and session-scoped. Subsequent route edits, refresh or restart invalidate the snapshot. A new successful Apply replaces the previous snapshot. Undo is disabled during a transaction; after successful Undo the button disappears."
        ]
      },
      {
        "kind": "p",
        "items": [
          "The restored route is persisted before publication. If saving fails, review the error and retry when storage is available."
        ]
      }
    ]
  },
  {
    "id": "help-persistence",
    "title": "Autosave, workspace recovery and My Routes",
    "category": "Storage and troubleshooting",
    "keywords": [
      "save",
      "reload",
      "browser",
      "indexeddb",
      "localstorage",
      "backup",
      "account",
      "guest"
    ],
    "summary": "The active route autosaves independently of My Routes snapshots. IndexedDB is primary, with localStorage fallback and best-effort recovery. Storage is scoped to browser profile, origin and guest or connected account workspace.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "The active route autosaves independently of My Routes snapshots. IndexedDB is primary, with localStorage fallback and best-effort recovery. Storage is scoped to browser profile, origin and guest or connected account workspace."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Workspace transitions coordinate saves with route transactions. Concurrent edits are preserved and failed recovery warns and schedules a retry. Persistent storage failure can still prevent saving."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Export GPX for portable backups. Clearing site data, private browsing and changing origins may prevent restoration. Concurrent tabs are not coordinated; hosted account storage and cross-device synchronization are not implemented."
        ]
      }
    ]
  },
  {
    "id": "help-routing",
    "title": "Production routing configuration and troubleshooting",
    "category": "Storage and troubleshooting",
    "keywords": [
      "heigit",
      "ors",
      "openrouteservice",
      "api",
      "key",
      "401",
      "403",
      "404",
      "410",
      "429",
      "timeout",
      "quota",
      "warning",
      "disabled"
    ],
    "summary": "Production cycling routing requires a running API with ORS_ROUTING_ENABLED=true and a server-side ORS_API_KEY (or HEIGIT_API_KEY). The official base URL is https://api.heigit.org/openrouteservice. Never put credentials in frontend settings or share them.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Production cycling routing requires a running API with ORS_ROUTING_ENABLED=true and a server-side ORS_API_KEY (or HEIGIT_API_KEY). The official base URL is https://api.heigit.org/openrouteservice. Never put credentials in frontend settings or share them."
        ]
      },
      {
        "kind": "p",
        "items": [
          "The API routing/status endpoint reports configuration availability, not successful provider authentication. Restart the API after changing its environment. Disabled routing allows test previews only."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Provider HTTP 401: check the key; 403: check key and Directions entitlement; 404: no route found; 410: retired endpoint, check the official URL; 429: quota or rate limit, retry later. Timeouts or service failures require retrying when available."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Cycling legs have a 15-second server timeout and 50 m endpoint snapping tolerance. Short off-network access links may be included; missing elevation remains unknown. Warning code 4 indicates detailed road access restrictions may be unavailable. Verify actual access and conditions; no route safety guarantee."
        ]
      }
    ]
  },
  {
    "id": "help-release",
    "title": "What is new in v1.3.0",
    "category": "Reference",
    "keywords": [
      "release",
      "version",
      "enhancements",
      "searchable",
      "help",
      "elevation",
      "auto compute",
      "poi",
      "nighttime"
    ],
    "summary": "Auto Compute, Enhanced POI Discovery, new-stop route insertion, checkpoint-list folding and consistent numeric display precision.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "Auto Compute, Enhanced POI Discovery, new-stop route insertion, checkpoint-list folding and consistent numeric display precision."
        ]
      },
      {
        "kind": "ul",
        "items": [
          "Calculate and compare pacing strategies with rider limits, automatic nighttime determination, checkpoint time constraints and optional terrain-aware pacing. Apply a verified plan or restore the prior plan with Undo Auto Compute.",
          "Discover 36 mapped facility types in six categories with seven presets and three geographic search scopes. Automatic provider selection and bounded failover report coverage gaps.",
          "Add new stops directly or by a cycling out-and-back; discover and preview without changing the route.",
          "Collapse the checkpoint list to reduce scrolling. Modify Route and Print checkpoints use primary blue styling."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Localized route modification, elevation profile, searchable Help, browser persistence and Ride with GPS import remain available from previous releases."
        ]
      }
    ]
  },
  {
    "id": "help-web-analytics",
    "title": "Web analytics and privacy",
    "category": "Reference",
    "keywords": [
      "cloudflare",
      "privacy",
      "traffic",
      "visitors",
      "telemetry",
      "cookies"
    ],
    "summary": "Optional Cloudflare Web Analytics measures aggregate traffic and web performance on configured production deployments.",
    "blocks": [
      {
        "kind": "p",
        "items": [
          "The official ERP deployment may enable Cloudflare Web Analytics to measure visits, page views, browser and device information, geographic trends and page performance. These statistics are not exact counts of individual people or currently connected users."
        ]
      },
      {
        "kind": "p",
        "items": [
          "ERP does not explicitly send imported route files, route coordinates, checkpoint names or account credentials to the analytics service. The third-party beacon collects web measurement information, including page URLs and performance data. ERP adds no analytics-specific cookies or persistent user identifiers."
        ]
      },
      {
        "kind": "p",
        "items": [
          "Analytics is disabled by default for development and independent installations. Browser privacy controls may block the beacon without preventing route planning. Deployment operators can disable analytics by rebuilding with VITE_WEB_ANALYTICS_ENABLED=false."
        ]
      },
      {
        "kind": "p",
        "items": [
          "For information about the provider, see Cloudflare Web Analytics documentation at https://developers.cloudflare.com/web-analytics/."
        ]
      }
    ]
  }
]
