# AnyRoad

AnyRoad is an indoor-cycling platform concept: riders select connected real-world roads, generate reusable virtual worlds from them, then ride those worlds using a locally connected smart trainer.

## Route-planner preview

The current deliverable is a dependency-free, responsive web preview of the route-planning screen. Open `index.html` in a modern browser to try it. Select a featured route to update the map and ride summary, or switch to Free ride to reveal selectable junctions. Route shapes, locations, distance, climb, and duration are illustrative sample data, not verified map or elevation data.

## Product requirements and target architecture

- **Web route planner:** Show roads from a map and routing-data provider. Let users select connected road segments, build a fixed loop, or make a ride with choices at each junction. Bound route size and generation work, and show estimated build time before submitting a world job. Map provider choice is open; evaluate Mapbox, OpenStreetMap-based services, and alternatives for road/elevation coverage, routing, attribution, licensing, data-retention rights, rate limits, and cost.
- **World generation and reuse:** A cloud service turns the selected road geometry and elevation into a low-poly ride world with suitable rural or town scenery. Generation is asynchronous, bounded, and reports progress/failure. Store completed worlds in cloud storage for reuse rather than regenerating them. Cache identity should account for normalized route geometry, map/elevation source and revision, generator version, and world settings. A reused world asset must not bypass owner privacy or sharing permissions.
- **Accounts, worlds, and sharing:** Users have profiles containing the personal and equipment inputs needed for virtual-speed calculation, following the conventions of indoor-cycling platforms. Users own the worlds they create. New worlds are private by default; their owners can publish them for other users. Enforce ownership and visibility in the service/API as well as the UI. Finalize the exact profile schema and generation limits before implementation, and collect only the inputs needed for speed simulation and service operation.
- **Ride clients and sensors:** The web planner does not connect to hardware. The app running the ride—especially the Apple TV client—connects locally to smart trainers using Bluetooth FTMS and Wahoo Wi-Fi Direct, and to supported power and heart-rate sensors. The client uses profile and sensor data to calculate virtual speed, send standard trainer control, and record the activity. Other platforms should follow the same route, world, and activity contracts.
- **Activities and integrations:** Every completed ride produces a standards-valid FIT activity. Store the user's activity/FIT data encrypted and access-controlled per user in cloud storage. Provide explicit account linking and upload to services such as Strava and Garmin Connect; protect integration credentials and allow users to disconnect/revoke access.

Keep the map provider, cloud world builder/storage, account/activity service, and platform-specific ride clients as separate interfaces. This lets the planner and ride clients share stable route/world/activity identifiers without putting trainer pairing in the browser or binding the product to one map vendor.

## Current implementation boundary

This repository currently contains only the static route-planner preview. It does not yet have real road selection, map/elevation APIs, accounts, cloud storage or generation, privacy/sharing, a low-poly ride renderer, Apple TV or other native clients, trainer/sensor connections, ride recording, FIT export, or third-party uploads. The device setup control explains that pairing belongs on the ride device; it does not pretend to pair from the web preview.
