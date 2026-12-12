const DEFAULT_CENTER = [50.7671, 15.0562];
const DEFAULT_ZOOM = 14;
const MAX_QUERY_AREA_KM2 = 60;
const MAX_ROAD_SEGMENTS = 12000;
const MAX_LOADED_ROAD_SEGMENTS = 24000;
const MAX_SELECTED_SEGMENTS = 500;
const MAX_ELEVATION_SAMPLES = 500;
const MAX_GLO30_TILES_CACHED = 8;
const ELEVATION_SPACING_METERS = 50;
const DMR5G_SPACING_METERS = 50;
const ELEVATION_API = "https://api.open-meteo.com/v1/elevation";
const DMR5G_IDENTIFY_API = "https://ags.cuzk.gov.cz/arcgis2/rest/services/dmr5g/ImageServer/identify";
const GLO30_TILE_API = "/api/glo30/";
const DMR5G_BATCH_SIZE = 50;
const DMR5G_COVERAGE_BOUNDS = { south: 48.4, west: 11.8, north: 51.2, east: 19.1 };
const ELEVATION_SOURCES = {
  dmr5g: {
    provider: "ČÚZK",
    dataset: "DMR 5G",
    service: DMR5G_IDENTIFY_API,
    sourceUrl: "https://geoportal.cuzk.cz/Default.aspx?mode=TextMeta&side=vyskopis&metadataID=CZ-CUZK-DMR5G-V",
    resolutionMeters: 2,
    verticalDatum: "Bpv (EPSG:8357)",
    license: "CC BY 4.0",
    attribution: "© ČÚZK",
    dataVintage: "Laser survey 2009-2013; no fixed update cycle"
  },
  glo30: {
    provider: "Copernicus Programme",
    dataset: "Copernicus DEM GLO-30 Public",
    service: GLO30_TILE_API,
    sourceUrl: "https://copernicus-dem-30m.s3.amazonaws.com/readme.html",
    resolutionMeters: 30,
    verticalDatum: "EGM2008",
    attribution: "Copernicus Programme",
    license: "Copernicus DEM license",
    dataVintage: "2021 release; public tile coverage is incomplete"
  },
  glo90: {
    provider: "Open-Meteo Elevation API",
    dataset: "Copernicus DEM GLO-90",
    service: ELEVATION_API,
    sourceUrl: "https://open-meteo.com/en/docs/elevation-api",
    resolutionMeters: 90,
    verticalDatum: "Source-native; not verified against Bpv",
    attribution: "Open-Meteo; Copernicus Programme"
  }
};
const OVERPASS_ENDPOINTS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter"
];
const HIGHWAY_FILTER = "^(primary|secondary|tertiary|unclassified|residential|living_street|road|cycleway|track)$";

const elements = {
  loadRoads: document.querySelector("#load-roads"),
  roadStatus: document.querySelector("#road-status"),
  undoSegment: document.querySelector("#undo-segment"),
  clearRoute: document.querySelector("#clear-route"),
  selectedRoadCount: document.querySelector("#selected-road-count"),
  selectedNodeCount: document.querySelector("#selected-node-count"),
  elevationTitle: document.querySelector("#elevation-title"),
  elevationMessage: document.querySelector("#elevation-message"),
  requestElevation: document.querySelector("#request-elevation"),
  exportRoute: document.querySelector("#export-route"),
  exportRouteFooter: document.querySelector("#export-route-footer"),
  modeButtons: [...document.querySelectorAll(".mode-button")],
  mapStage: document.querySelector(".map-stage"),
  mapLocation: document.querySelector("#map-location"),
  mapCaption: document.querySelector("#map-caption-text"),
  summaryCategory: document.querySelector("#summary-category"),
  summaryName: document.querySelector("#summary-name"),
  summaryDescription: document.querySelector("#summary-description"),
  summaryDistance: document.querySelector("#summary-distance"),
  summaryElevation: document.querySelector("#summary-elevation"),
  summarySegments: document.querySelector("#summary-segments"),
  mapHint: document.querySelector("#map-hint"),
  openRideHint: document.querySelector("#open-ride-hint"),
  barRouteName: document.querySelector("#bar-route-name"),
  barRouteDetail: document.querySelector("#bar-route-detail"),
  rideStatus: document.querySelector("#ride-status"),
  toast: document.querySelector("#toast")
};

let map;
let roadsLayer;
let selectedRoadsLayer;
let junctionLayer;
let currentMode = "loop";
let roadFeatures = [];
let roadFeaturesById = new Map();
let roadLayersById = new Map();
let roadEdgesByNode = new Map();
let nodeCoordinates = new Map();
let selectedEdges = [];
let selectedEdgeIds = new Set();
let roadsRetrievedAt = null;
let roadsEndpoint = null;
let osmBaseTimestamp = null;
let roadSourceSnapshots = [];
let elevationAbortController = null;
let elevationTimer = null;
let elevationCache = new Map();
let glo30TileCache = new Map();
let elevationReport = null;
let toastTimeout;

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => elements.toast.classList.remove("is-visible"), 4000);
}

function setRoadStatus(message, isError = false) {
  elements.roadStatus.textContent = message;
  elements.roadStatus.classList.toggle("is-error", isError);
}

function initMap() {
  if (!window.L) {
    setRoadStatus("The map library did not load. Check your internet connection and reload.", true);
    return;
  }

  map = L.map("map", { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, attributionControl: false });
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).addTo(map);
  L.control.attribution({ position: "bottomleft" }).addTo(map);
  const roadsRenderer = L.canvas({ padding: 0.5, tolerance: 6 });
  roadsLayer = L.geoJSON(null, {
    renderer: roadsRenderer,
    style: roadStyle,
    onEachFeature: attachRoadInteractions
  }).addTo(map);
  selectedRoadsLayer = L.geoJSON(null, {
    renderer: roadsRenderer,
    style: () => ({ color: "#b9ed63", weight: 7, opacity: 0.96, lineCap: "round", lineJoin: "round" }),
    interactive: false
  }).addTo(map);
  junctionLayer = L.layerGroup().addTo(map);
  map.on("moveend", updateMapLocation);
}

function roadStyle(feature) {
  const highway = feature.properties.highway;
  const weight = highway === "primary" ? 4.5 : highway === "secondary" ? 4 : 3.5;
  return {
    color: "#50604e",
    weight,
    opacity: 0.58,
    lineCap: "round",
    lineJoin: "round"
  };
}

function attachRoadInteractions(feature, layer) {
  roadLayersById.set(feature.id, layer);
  layer.on("click", () => addRoadSegment(feature));
  layer.on("mouseover", () => {
    if (!selectedEdgeIds.has(feature.id)) layer.setStyle({ color: "#ffffff", weight: 6, opacity: 1 });
  });
  layer.on("mouseout", () => {
    if (!selectedEdgeIds.has(feature.id)) layer.setStyle(roadStyle(feature));
  });
}

function updateMapLocation() {
  if (!map) return;
  const center = map.getCenter();
  const defaultDistance = haversineMeters(
    DEFAULT_CENTER[0], DEFAULT_CENTER[1], center.lat, center.lng
  );
  elements.mapLocation.textContent = defaultDistance < 5000
    ? "Northern Bohemia, Czechia"
    : `${center.lat.toFixed(3)}°, ${center.lng.toFixed(3)}°`;
}

function getViewportAreaKm2(bounds) {
  const latitudeSpan = bounds.getNorth() - bounds.getSouth();
  const longitudeSpan = bounds.getEast() - bounds.getWest();
  const averageLatitude = (bounds.getNorth() + bounds.getSouth()) / 2;
  const heightKm = latitudeSpan * 111.32;
  const widthKm = longitudeSpan * 111.32 * Math.cos(averageLatitude * Math.PI / 180);
  return heightKm * widthKm;
}

function buildOverpassQuery(bounds) {
  const bbox = [
    bounds.getSouth().toFixed(5),
    bounds.getWest().toFixed(5),
    bounds.getNorth().toFixed(5),
    bounds.getEast().toFixed(5)
  ].join(",");
  return `[out:json][timeout:30];way["highway"~"${HIGHWAY_FILTER}"](${bbox});out body geom;`;
}

async function fetchOverpassData(query, signal) {
  const failures = [];

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const requestController = new AbortController();
    const timeout = window.setTimeout(() => requestController.abort(), 12000);
    const abortRequest = () => requestController.abort();
    if (signal) signal.addEventListener("abort", abortRequest, { once: true });

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: new URLSearchParams({ data: query }),
        signal: requestController.signal
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.text();
      if (!body.trimStart().startsWith("{")) throw new Error("The road service returned a non-JSON error response.");
      const data = JSON.parse(body);
      if (!Array.isArray(data.elements)) throw new Error("The road service returned an unexpected response.");
      return { data, endpoint };
    } catch (error) {
      if (signal && signal.aborted) throw error;
      failures.push(`${new URL(endpoint).hostname}: ${error.name === "AbortError" ? "request timed out" : error.message}`);
    } finally {
      window.clearTimeout(timeout);
      if (signal) signal.removeEventListener("abort", abortRequest);
    }
  }

  throw new Error(`Could not load roads from Overpass (${failures.join("; ")}).`);
}

function buildRoadFeatures(osmElements) {
  const ways = osmElements.filter((element) =>
    element.type === "way" &&
    element.tags &&
    element.tags.highway &&
    Array.isArray(element.nodes) &&
    Array.isArray(element.geometry) &&
    element.nodes.length === element.geometry.length &&
    element.nodes.length > 1
  );
  const nodeWayCounts = new Map();

  ways.forEach((way) => {
    new Set(way.nodes.map(String)).forEach((nodeId) => {
      nodeWayCounts.set(nodeId, (nodeWayCounts.get(nodeId) || 0) + 1);
    });
  });

  const features = [];
  ways.forEach((way) => {
    const cuts = [];
    way.nodes.forEach((nodeId, index) => {
      if (index === 0 || index === way.nodes.length - 1 || nodeWayCounts.get(String(nodeId)) > 1) {
        cuts.push(index);
      }
    });

    for (let cutIndex = 0; cutIndex < cuts.length - 1; cutIndex += 1) {
      const startIndex = cuts[cutIndex];
      const endIndex = cuts[cutIndex + 1];
      const coordinates = way.geometry
        .slice(startIndex, endIndex + 1)
        .map((point) => [Number(point.lon), Number(point.lat)]);

      if (coordinates.length < 2 || coordinates.some((point) => !point.every(Number.isFinite))) continue;

      const id = `${way.id}:${startIndex}-${endIndex}`;
      const feature = {
        type: "Feature",
        id,
        geometry: { type: "LineString", coordinates },
        properties: {
          id,
          osmWayId: way.id,
          osmVersion: way.version || null,
          startNode: String(way.nodes[startIndex]),
          endNode: String(way.nodes[endIndex]),
          nodeIds: way.nodes.slice(startIndex, endIndex + 1).map(String),
          highway: way.tags.highway,
          name: way.tags.name || "",
          ref: way.tags.ref || "",
          surface: way.tags.surface || "",
          tags: way.tags
        }
      };

      features.push(feature);
    }
  });

  return features;
}

function addRoadEdge(feature) {
  const properties = feature.properties;
  [properties.startNode, properties.endNode].forEach((nodeId) => {
    const edges = roadEdgesByNode.get(nodeId) || [];
    edges.push(feature);
    roadEdgesByNode.set(nodeId, edges);
  });
}

function setNodeCoordinate(nodeId, coordinate) {
  if (!nodeCoordinates.has(nodeId)) nodeCoordinates.set(nodeId, coordinate);
}

async function loadRoadsInView() {
  if (!map || elements.loadRoads.disabled) return;
  const bounds = map.getBounds();
  const areaKm2 = getViewportAreaKm2(bounds);
  if (areaKm2 > MAX_QUERY_AREA_KM2) {
    setRoadStatus(`Zoom in before loading roads. The visible area is ${Math.round(areaKm2)} km²; the preview limit is ${MAX_QUERY_AREA_KM2} km².`, true);
    return;
  }

  const controller = new AbortController();
  elements.loadRoads.disabled = true;
  setRoadStatus("Loading roads in this view. Existing roads and route selections will be kept…");

  try {
    const response = await fetchOverpassData(buildOverpassQuery(bounds), controller.signal);
    const data = response.data;
    const features = buildRoadFeatures(data.elements);
    if (features.length > MAX_ROAD_SEGMENTS) {
      throw new Error(`This area contains ${features.length} road segments. Zoom in to load at most ${MAX_ROAD_SEGMENTS} at a time.`);
    }
    const updatedFeaturesById = new Map(roadFeaturesById);
    features.forEach((feature) => updatedFeaturesById.set(feature.id, feature));
    if (updatedFeaturesById.size > MAX_LOADED_ROAD_SEGMENTS) {
      throw new Error(`The loaded road cache would exceed ${MAX_LOADED_ROAD_SEGMENTS} segments. Reload the planner and load a smaller area.`);
    }

    roadFeaturesById = updatedFeaturesById;
    roadFeatures = [...roadFeaturesById.values()];
    selectedEdges = selectedEdges.map((feature) => roadFeaturesById.get(feature.id) || feature);
    const retrievedAt = new Date().toISOString();
    roadsRetrievedAt = retrievedAt;
    roadsEndpoint = response.endpoint;
    osmBaseTimestamp = data.osm3s && data.osm3s.timestamp_osm_base
      ? data.osm3s.timestamp_osm_base
      : null;
    roadSourceSnapshots.push({
      endpoint: response.endpoint,
      retrievedAt,
      osmDataTimestamp: osmBaseTimestamp,
      segmentCount: features.length
    });
    roadsLayer.clearLayers();
    roadLayersById.clear();
    roadEdgesByNode = new Map();
    nodeCoordinates = new Map();
    roadFeatures.forEach((feature) => {
      addRoadEdge(feature);
      setNodeCoordinate(feature.properties.startNode, feature.geometry.coordinates[0]);
      setNodeCoordinate(
        feature.properties.endNode,
        feature.geometry.coordinates[feature.geometry.coordinates.length - 1]
      );
    });
    roadsLayer.addData({ type: "FeatureCollection", features: roadFeatures });
    updateSelection();

    if (roadFeatures.length === 0) {
      setRoadStatus("No supported roads found in this view. Pan to another area or zoom out slightly.");
    } else if (features.length === 0) {
      setRoadStatus("No new supported roads found in this view. Previously loaded roads and the route selection are unchanged.");
    } else {
      const selectedMessage = selectedEdges.length
        ? ` ${selectedEdges.length} selected segment${selectedEdges.length === 1 ? "" : "s"} kept.`
        : " Click a road to start.";
      setRoadStatus(`${features.length.toLocaleString()} road segments found in this view; ${roadFeatures.length.toLocaleString()} distinct segments loaded across ${roadSourceSnapshots.length} view${roadSourceSnapshots.length === 1 ? "" : "s"}.${selectedMessage} Pan and load another area to extend the network.`);
    }
  } catch (error) {
    if (error.name !== "AbortError") {
      setRoadStatus(error.message || "Road data could not be loaded. Try again in a smaller area.", true);
    }
  } finally {
    elements.loadRoads.disabled = false;
  }
}

function selectedNodeDegrees(edges = selectedEdges) {
  const degrees = new Map();
  edges.forEach((feature) => {
    const nodeIds = feature.properties.nodeIds || [
      feature.properties.startNode,
      feature.properties.endNode
    ];
    nodeIds.forEach((nodeId, index) => {
      const contribution = index === 0 || index === nodeIds.length - 1 ? 1 : 2;
      degrees.set(nodeId, (degrees.get(nodeId) || 0) + contribution);
    });
  });
  return degrees;
}

function selectedRoadNodes() {
  return new Set(selectedEdges.flatMap((feature) =>
    feature.properties.nodeIds || [
      feature.properties.startNode,
      feature.properties.endNode
    ]
  ));
}

function selectedNodes() {
  const nodes = new Set(selectedEdges.flatMap((feature) => [
    feature.properties.startNode,
    feature.properties.endNode
  ]));
  selectedRoadNodes().forEach((nodeId) => {
    if (roadEdgesByNode.has(nodeId)) nodes.add(nodeId);
  });
  return nodes;
}

function isClosedLoop() {
  if (selectedEdges.length === 0) return false;
  const degrees = selectedNodeDegrees();
  return [...degrees.values()].every((degree) => degree === 2);
}

function isRoadAccessibleByBicycle(feature) {
  const tags = feature.properties.tags || {};
  const access = (tags.access || "").toLowerCase();
  const bicycle = (tags.bicycle || "").toLowerCase();
  return access !== "private" && access !== "no" && bicycle !== "private" && bicycle !== "no";
}

function canAddRoadSegment(feature) {
  if (!isRoadAccessibleByBicycle(feature)) {
    showToast("OpenStreetMap marks this segment as private or not accessible by bicycle.");
    return false;
  }
  if (selectedEdgeIds.has(feature.id)) {
    showToast("That road segment is already selected. Use Undo to remove the last segment.");
    return false;
  }
  if (selectedEdges.length >= MAX_SELECTED_SEGMENTS) {
    showToast(`The preview is limited to ${MAX_SELECTED_SEGMENTS} road segments per export.`);
    return false;
  }
  if (selectedEdges.length === 0) return true;

  const { startNode, endNode } = feature.properties;
  const connected = selectedRoadNodes();
  if (!connected.has(startNode) && !connected.has(endNode)) {
    showToast("Choose a road that touches the selected network at a junction.");
    return false;
  }

  if (currentMode === "loop") {
    const candidateDegrees = selectedNodeDegrees();
    candidateDegrees.set(startNode, (candidateDegrees.get(startNode) || 0) + 1);
    candidateDegrees.set(endNode, (candidateDegrees.get(endNode) || 0) + 1);
    if ([...candidateDegrees.values()].some((degree) => degree > 2)) {
      showToast("A loop can use only two selected roads at each junction. Switch to Ride network for branches.");
      return false;
    }
  }

  return true;
}

function pushPriority(queue, entry) {
  let index = queue.push(entry) - 1;
  while (index > 0) {
    const parentIndex = Math.floor((index - 1) / 2);
    if (queue[parentIndex].distance <= entry.distance) break;
    queue[index] = queue[parentIndex];
    index = parentIndex;
  }
  queue[index] = entry;
}

function popPriority(queue) {
  const first = queue[0];
  const last = queue.pop();
  if (queue.length > 0) {
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      if (left >= queue.length) break;
      const child = right < queue.length && queue[right].distance < queue[left].distance
        ? right
        : left;
      if (queue[child].distance >= last.distance) break;
      queue[index] = queue[child];
      index = child;
    }
    queue[index] = last;
  }
  return first;
}

function findShortestConnectionPath(targetFeature) {
  const selectedDegrees = selectedNodeDegrees();
  const selectedRoadNodeSet = selectedRoadNodes();
  const startNodes = currentMode === "loop"
    ? [...selectedDegrees].filter(([, degree]) => degree === 1).map(([nodeId]) => nodeId)
    : [...selectedRoadNodeSet];
  const startNodeSet = new Set(startNodes.filter((nodeId) => roadEdgesByNode.has(nodeId)));
  if (startNodeSet.size === 0) return null;

  const targetNodes = new Set([
    targetFeature.properties.startNode,
    targetFeature.properties.endNode
  ]);
  const distances = new Map();
  const previous = new Map();
  const queue = [];
  startNodeSet.forEach((nodeId) => {
    distances.set(nodeId, 0);
    pushPriority(queue, { nodeId, distance: 0 });
  });

  let destination = null;
  while (queue.length > 0) {
    const current = popPriority(queue);
    if (current.distance !== distances.get(current.nodeId)) continue;
    if (targetNodes.has(current.nodeId)) {
      destination = current.nodeId;
      break;
    }

    const adjacentEdges = roadEdgesByNode.get(current.nodeId) || [];
    adjacentEdges.forEach((edge) => {
      if (edge.id === targetFeature.id ||
          selectedEdgeIds.has(edge.id) ||
          !isRoadAccessibleByBicycle(edge)) return;

      const { startNode, endNode } = edge.properties;
      const nextNode = startNode === current.nodeId
        ? endNode
        : endNode === current.nodeId
          ? startNode
          : null;
      if (!nextNode) return;
      if (currentMode === "loop" && selectedDegrees.has(nextNode)) return;

      const distance = current.distance + lineLengthMeters(edge.geometry.coordinates);
      if (distance >= (distances.get(nextNode) ?? Infinity)) return;
      distances.set(nextNode, distance);
      previous.set(nextNode, { nodeId: current.nodeId, edge });
      pushPriority(queue, { nodeId: nextNode, distance });
    });
  }

  if (!destination) return null;
  const path = [];
  let nodeId = destination;
  while (!startNodeSet.has(nodeId)) {
    const step = previous.get(nodeId);
    if (!step) return null;
    path.push(step.edge);
    nodeId = step.nodeId;
  }
  return path.reverse();
}

function addRoadSegment(feature) {
  if (!isRoadAccessibleByBicycle(feature) || selectedEdges.length >= MAX_SELECTED_SEGMENTS) {
    canAddRoadSegment(feature);
    return;
  }

  const selectedNodes = selectedRoadNodes();
  const connectsDirectly = selectedEdges.length === 0 ||
    selectedNodes.has(feature.properties.startNode) ||
    selectedNodes.has(feature.properties.endNode);
  const connectionPath = connectsDirectly ? [] : findShortestConnectionPath(feature);
  if (connectionPath === null) {
    showToast("No loaded cycling route connects this road to your selection. Load roads in the connecting area and try again.");
    return;
  }

  const additions = [...connectionPath, feature];
  if (selectedEdges.length + additions.length > MAX_SELECTED_SEGMENTS) {
    showToast(`Connecting this road would exceed the ${MAX_SELECTED_SEGMENTS}-segment preview limit.`);
    return;
  }

  const originalCount = selectedEdges.length;
  for (const edge of additions) {
    if (!canAddRoadSegment(edge)) {
      while (selectedEdges.length > originalCount) {
        selectedEdgeIds.delete(selectedEdges.pop().id);
      }
      updateSelection();
      return;
    }
    selectedEdges.push(edge);
    selectedEdgeIds.add(edge.id);
  }
  updateSelection();

  const roadName = feature.properties.name || feature.properties.ref || feature.properties.highway;
  setRoadStatus(`${selectedEdges.length} road segments selected.${connectionPath.length ? ` ${connectionPath.length} connecting segment${connectionPath.length === 1 ? "" : "s"} added by shortest path.` : " Add another road or export the route."}`);
  showToast(connectionPath.length
    ? `Auto-connected ${connectionPath.length} road segment${connectionPath.length === 1 ? "" : "s"}. Added ${roadName}.`
    : `Added ${roadName}.`);
}

function clearSelection() {
  selectedEdges = [];
  selectedEdgeIds.clear();
  updateSelection();
  setRoadStatus(roadFeatures.length
    ? `${roadFeatures.length.toLocaleString()} road segments loaded across ${roadSourceSnapshots.length} view${roadSourceSnapshots.length === 1 ? "" : "s"}. Click a road to start.`
    : "Move to an area and load its roads. Start near Liberec, Czechia.");
}

function updateSelection() {
  if (selectedRoadsLayer) {
    selectedRoadsLayer.clearLayers();
    selectedRoadsLayer.addData({
      type: "FeatureCollection",
      features: selectedEdges
    });
  }

  roadLayersById.forEach((layer, id) => {
    const feature = roadFeaturesById.get(id);
    if (feature) layer.setStyle(roadStyle(feature));
  });
  selectedEdgeIds.forEach((id) => {
    const layer = roadLayersById.get(id);
    if (layer) layer.setStyle({ color: "#c5ef6b", weight: 5.5, opacity: 0.9, lineCap: "round", lineJoin: "round" });
  });
  updateJunctionMarkers();

  const distanceMeters = selectedEdges.reduce((total, feature) =>
    total + lineLengthMeters(feature.geometry.coordinates), 0);
  const nodes = selectedNodes();
  const loopClosed = isClosedLoop();
  const exportReady = selectedEdges.length > 0 && (currentMode === "open" || loopClosed);

  elements.selectedRoadCount.textContent = String(selectedEdges.length);
  elements.selectedNodeCount.textContent = String(nodes.size);
  elements.summaryDistance.textContent = (distanceMeters / 1000).toFixed(1);
  elements.summaryElevation.textContent = elevationReport &&
    elevationReport.signature === selectionSignature() &&
    Number.isFinite(elevationReport.ascentMeters)
    ? Math.round(elevationReport.ascentMeters).toLocaleString()
    : "—";
  elements.summarySegments.textContent = String(selectedEdges.length);
  elements.summaryCategory.textContent = currentMode === "loop"
    ? (loopClosed ? "CLOSED LOOP" : "LOOP IN PROGRESS")
    : "CONNECTED RIDE NETWORK";
  elements.summaryName.textContent = selectedEdges.length
    ? (currentMode === "loop" && loopClosed ? "Loop route" : "Custom route")
    : "Your route";
  elements.summaryDescription.textContent = selectedEdges.length
    ? currentMode === "loop"
      ? loopClosed
        ? "Closed circuit selected. Add another road or export; loading more map views keeps this selection."
        : "Click the next route stretch; the shortest loaded connectors are added automatically. Load more map views if needed."
      : "Click any loaded road to extend the network by the shortest available path. Load more views to reveal junction choices."
    : "Load roads, select route anchors, and the shortest loaded connector will be added automatically.";
  elements.mapCaption.textContent = selectedEdges.length
    ? `${selectedEdges.length} SELECTED ROAD${selectedEdges.length === 1 ? "" : "S"}`
    : "SELECT CONNECTED ROADS";
  elements.barRouteName.textContent = selectedEdges.length
    ? `${selectedEdges.length} road segment${selectedEdges.length === 1 ? "" : "s"}`
    : "No roads selected";
  elements.barRouteDetail.innerHTML = `${elements.mapLocation.textContent} <span class="detail-dot">·</span> ${(distanceMeters / 1000).toFixed(1)} km`;
  elements.rideStatus.textContent = !selectedEdges.length
    ? "SELECT CONNECTED ROADS"
    : currentMode === "loop"
      ? (loopClosed ? "CLOSED LOOP READY TO EXPORT" : "CONTINUE TO CLOSE THE LOOP")
      : "CONNECTED NETWORK READY TO EXPORT";
  elements.undoSegment.disabled = selectedEdges.length === 0;
  elements.clearRoute.disabled = selectedEdges.length === 0;
  elements.requestElevation.disabled = selectedEdges.length === 0;
  elements.exportRoute.disabled = !exportReady;
  elements.exportRouteFooter.disabled = !exportReady;
  elements.mapHint.hidden = selectedEdges.length > 0 || currentMode === "open";
  elements.openRideHint.hidden = currentMode !== "open";
  scheduleElevationUpdate();
}

function updateJunctionMarkers() {
  if (!junctionLayer) return;
  junctionLayer.clearLayers();
  if (currentMode !== "open" || selectedEdges.length === 0) return;

  selectedRoadNodes().forEach((nodeId) => {
    const availableEdges = roadEdgesByNode.get(nodeId) || [];
    const unselectedChoices = availableEdges.filter((feature) => !selectedEdgeIds.has(feature.id));
    if (unselectedChoices.length === 0) return;
    const coordinate = nodeCoordinates.get(nodeId);
    if (!coordinate) return;

    L.circleMarker([coordinate[1], coordinate[0]], {
      radius: 5,
      color: "#26351f",
      weight: 2,
      fillColor: "#c5ef6b",
      fillOpacity: 0.95
    }).bindTooltip(`${unselectedChoices.length} connected road choice${unselectedChoices.length === 1 ? "" : "s"}`)
      .addTo(junctionLayer);
  });
}

function scheduleElevationUpdate() {
  window.clearTimeout(elevationTimer);
  if (elevationAbortController) elevationAbortController.abort();
  elevationReport = null;

  if (selectedEdges.length === 0) {
    elements.elevationTitle.textContent = "ELEVATION NOT LOADED";
    elements.elevationMessage.textContent = "Select roads to estimate their elevation. Lower-resolution data may misrepresent road gradients.";
    return;
  }

  elements.elevationTitle.textContent = "CHECKING CZECH DMR 5G";
  elements.elevationMessage.textContent = "Checking ČÚZK’s 2 m DMR 5G in Czechia, then 30 m Copernicus GLO-30 tiles, with 90 m GLO-90 only where GLO-30 is unavailable.";
  elevationTimer = window.setTimeout(loadElevationForSelection, 450);
}

function selectionSignature() {
  return selectedEdges.map((feature) => feature.id).join("|");
}

function sampleLine(coordinates, spacingMeters) {
  const cumulative = [0];
  for (let index = 1; index < coordinates.length; index += 1) {
    const previous = coordinates[index - 1];
    const current = coordinates[index];
    cumulative.push(cumulative[index - 1] + haversineMeters(
      previous[1], previous[0], current[1], current[0]
    ));
  }

  const totalDistance = cumulative[cumulative.length - 1];
  if (totalDistance === 0) return [coordinates[0]];
  const steps = Math.max(1, Math.ceil(totalDistance / spacingMeters));
  const samples = [];

  for (let sampleIndex = 0; sampleIndex <= steps; sampleIndex += 1) {
    const targetDistance = totalDistance * sampleIndex / steps;
    let segmentIndex = 1;
    while (segmentIndex < cumulative.length - 1 && cumulative[segmentIndex] < targetDistance) {
      segmentIndex += 1;
    }
    const segmentStart = cumulative[segmentIndex - 1];
    const segmentLength = cumulative[segmentIndex] - segmentStart;
    const ratio = segmentLength === 0 ? 0 : (targetDistance - segmentStart) / segmentLength;
    const start = coordinates[segmentIndex - 1];
    const end = coordinates[segmentIndex];
    samples.push([
      start[0] + (end[0] - start[0]) * ratio,
      start[1] + (end[1] - start[1]) * ratio
    ]);
  }

  return samples;
}

function coordinateKey(coordinate) {
  return `${coordinate[1].toFixed(5)},${coordinate[0].toFixed(5)}`;
}

async function fetchJSONWithTimeout(url, signal) {
  const requestController = new AbortController();
  let timedOut = false;
  const timeout = window.setTimeout(() => {
    timedOut = true;
    requestController.abort();
  }, 12000);
  const abortRequest = () => requestController.abort();
  if (signal) signal.addEventListener("abort", abortRequest, { once: true });

  try {
    const response = await fetch(url, { signal: requestController.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.text();
    if (!body.trimStart().startsWith("{")) throw new Error("The elevation service returned a non-JSON response.");
    return JSON.parse(body);
  } catch (error) {
    if (signal && signal.aborted) throw error;
    if (timedOut) throw new Error("The elevation request timed out.");
    throw error;
  } finally {
    window.clearTimeout(timeout);
    if (signal) signal.removeEventListener("abort", abortRequest);
  }
}

async function fetchDmr5gSamples(samples, signal) {
  const geometry = {
    points: samples.map((sample) => [sample.longitude, sample.latitude]),
    spatialReference: { wkid: 4326 }
  };
  const params = new URLSearchParams({
    geometry: JSON.stringify(geometry),
    geometryType: "esriGeometryMultipoint",
    returnGeometry: "false",
    returnCatalogItems: "false",
    returnPixelValues: "true",
    f: "json"
  });
  const data = await fetchJSONWithTimeout(`${DMR5G_IDENTIFY_API}?${params}`, signal);
  if (data.error) throw new Error(data.error.message || "ČÚZK DMR 5G returned an error.");
  if (!Array.isArray(data.results)) throw new Error("ČÚZK DMR 5G returned an incomplete sample response.");

  const resultsByIndex = new Map(data.results.map((result) => [Number(result.objectId), result]));
  return samples.map((sample, index) => {
    const result = resultsByIndex.get(index);
    if (!result) throw new Error("ČÚZK DMR 5G omitted a requested sample.");
    const elevationMeters = Number(result.value);
    return Number.isFinite(elevationMeters)
      ? {
        key: sample.key,
        elevationMeters,
        sourceKey: "dmr5g",
        ...ELEVATION_SOURCES.dmr5g
      }
      : null;
  });
}

function formatTileCoordinate(value, positiveHemisphere, negativeHemisphere, digits) {
  const degree = Math.floor(value);
  const hemisphere = degree < 0 ? negativeHemisphere : positiveHemisphere;
  return `${hemisphere}${String(Math.abs(degree)).padStart(digits, "0")}_00`;
}

function copernicusTileName(sample) {
  const longitude = sample.longitude === 180 ? -180 : sample.longitude;
  return `${formatTileCoordinate(sample.latitude, "N", "S", 2)}_${formatTileCoordinate(longitude, "E", "W", 3)}`;
}

async function getGlo30Image(tileName, signal) {
  if (!window.GeoTIFF || typeof window.GeoTIFF.fromUrl !== "function") {
    throw new Error("The GeoTIFF reader did not load.");
  }

  let tilePromise = glo30TileCache.get(tileName);
  if (!tilePromise) {
    tilePromise = window.GeoTIFF.fromUrl(`${GLO30_TILE_API}${tileName}`, { cache: true }, signal)
      .then((tiff) => tiff.getImage());
  } else {
    glo30TileCache.delete(tileName);
  }
  glo30TileCache.set(tileName, tilePromise);
  while (glo30TileCache.size > MAX_GLO30_TILES_CACHED) {
    glo30TileCache.delete(glo30TileCache.keys().next().value);
  }

  try {
    return await tilePromise;
  } catch (error) {
    if (glo30TileCache.get(tileName) === tilePromise) glo30TileCache.delete(tileName);
    throw error;
  }
}

function copernicusPixel(image, sample) {
  const [west, south, east, north] = image.getBoundingBox();
  if (sample.longitude < west || sample.longitude > east ||
      sample.latitude < south || sample.latitude > north) return null;

  return {
    x: Math.max(0, Math.min(image.getWidth() - 1, Math.floor(
      (sample.longitude - west) / (east - west) * image.getWidth()
    ))),
    y: Math.max(0, Math.min(image.getHeight() - 1, Math.floor(
      (north - sample.latitude) / (north - south) * image.getHeight()
    )))
  };
}

async function fetchGlo30Samples(samples, signal) {
  const tileGroups = new Map();
  samples.forEach((sample) => {
    const tileName = copernicusTileName(sample);
    const group = tileGroups.get(tileName) || [];
    group.push(sample);
    tileGroups.set(tileName, group);
  });

  const resultsByKey = new Map();
  const failures = [];
  for (const [tileName, tileSamples] of tileGroups) {
    try {
      const image = await getGlo30Image(tileName, signal);
      const blockWidth = image.getTileWidth();
      const blockHeight = image.getTileHeight();
      const blocks = new Map();

      tileSamples.forEach((sample) => {
        const pixel = copernicusPixel(image, sample);
        if (!pixel) return;
        const blockX = Math.floor(pixel.x / blockWidth) * blockWidth;
        const blockY = Math.floor(pixel.y / blockHeight) * blockHeight;
        const blockKey = `${blockX}:${blockY}`;
        const block = blocks.get(blockKey) || { x: blockX, y: blockY, points: [] };
        block.points.push({ sample, pixel });
        blocks.set(blockKey, block);
      });

      for (const block of blocks.values()) {
        const right = Math.min(image.getWidth(), block.x + blockWidth);
        const bottom = Math.min(image.getHeight(), block.y + blockHeight);
        const rasters = await image.readRasters({
          window: [block.x, block.y, right, bottom],
          samples: [0],
          signal
        });
        const values = rasters[0];
        const windowWidth = right - block.x;
        block.points.forEach(({ sample, pixel }) => {
          const elevationMeters = Number(values[(pixel.y - block.y) * windowWidth + pixel.x - block.x]);
          if (!Number.isFinite(elevationMeters) || elevationMeters < -1000 || elevationMeters > 10000) return;
          resultsByKey.set(sample.key, {
            key: sample.key,
            elevationMeters,
            sourceKey: "glo30",
            ...ELEVATION_SOURCES.glo30
          });
        });
      }
    } catch (error) {
      if (signal.aborted) throw error;
      failures.push({ tileName, message: error.message });
    }
  }

  return {
    results: samples.map((sample) => resultsByKey.get(sample.key) || null),
    failures
  };
}

async function fetchGlo90Samples(samples, signal) {
  const params = new URLSearchParams({
    latitude: samples.map((sample) => sample.latitude.toFixed(5)).join(","),
    longitude: samples.map((sample) => sample.longitude.toFixed(5)).join(",")
  });
  const data = await fetchJSONWithTimeout(`${ELEVATION_API}?${params}`, signal);
  if (!Array.isArray(data.elevation) || data.elevation.length !== samples.length) {
    throw new Error("Open-Meteo returned an incomplete elevation profile.");
  }
  return data.elevation.map((elevationMeters, index) => {
    if (!Number.isFinite(elevationMeters)) throw new Error("Open-Meteo returned an invalid elevation sample.");
    return {
      key: samples[index].key,
      elevationMeters,
      sourceKey: "glo90",
      ...ELEVATION_SOURCES.glo90
    };
  });
}

function buildEdgeElevationProfile(feature, keys, coordinates) {
  let distanceFromStartMeters = 0;
  let ascentMeters = 0;
  let validPairs = 0;
  let previousElevation = null;
  let previousCoordinate = null;

  const samples = keys.map((key, index) => {
    const coordinate = coordinates[index];
    const elevation = elevationCache.get(key) || null;
    let gradePercent = null;

    if (previousCoordinate) {
      const segmentDistance = haversineMeters(
        previousCoordinate[1], previousCoordinate[0], coordinate[1], coordinate[0]
      );
      distanceFromStartMeters += segmentDistance;
      if (previousElevation && elevation &&
          previousElevation.sourceKey === elevation.sourceKey &&
          previousElevation.verticalDatum === elevation.verticalDatum &&
          segmentDistance > 0) {
        const difference = elevation.elevationMeters - previousElevation.elevationMeters;
        const noiseThreshold = elevation.sourceKey === "dmr5g" ? 0.5 : 2;
        if (difference > noiseThreshold) ascentMeters += difference;
        gradePercent = Number((difference / segmentDistance * 100).toFixed(2));
        validPairs += 1;
      }
    }

    previousCoordinate = coordinate;
    previousElevation = elevation;
    return {
      sequence: index,
      distanceFromStartMeters: Number(distanceFromStartMeters.toFixed(1)),
      longitude: coordinate[0],
      latitude: coordinate[1],
      elevationMeters: elevation ? elevation.elevationMeters : null,
      source: elevation ? elevation.sourceKey : null,
      resolutionMeters: elevation ? elevation.resolutionMeters : null,
      verticalDatum: elevation ? elevation.verticalDatum : null,
      gradePercent
    };
  });

  return {
    roadSegmentId: feature.id,
    osmWayId: feature.properties.osmWayId,
    roadName: feature.properties.name || feature.properties.ref || "",
    estimatedAscentMeters: validPairs > 0 ? Number(ascentMeters.toFixed(1)) : null,
    samples
  };
}

function isWithinDmr5gCoverage(coordinate) {
  const longitude = coordinate[0];
  const latitude = coordinate[1];
  return latitude >= DMR5G_COVERAGE_BOUNDS.south &&
    latitude <= DMR5G_COVERAGE_BOUNDS.north &&
    longitude >= DMR5G_COVERAGE_BOUNDS.west &&
    longitude <= DMR5G_COVERAGE_BOUNDS.east;
}

function elevationSpacingForEdge(feature) {
  return feature.geometry.coordinates.some(isWithinDmr5gCoverage)
    ? DMR5G_SPACING_METERS
    : ELEVATION_SPACING_METERS;
}

async function loadElevationForSelection() {
  if (selectedEdges.length === 0) return;
  const signature = selectionSignature();
  const coordinatesByEdge = selectedEdges.map((feature) => sampleLine(
    feature.geometry.coordinates,
    elevationSpacingForEdge(feature)
  ));
  const uniqueSamples = new Map();
  const edgeSampleKeys = coordinatesByEdge.map((coordinates) => coordinates.map((coordinate) => {
    const key = coordinateKey(coordinate);
    if (!uniqueSamples.has(key)) uniqueSamples.set(key, { key, latitude: coordinate[1], longitude: coordinate[0] });
    return key;
  }));
  if (uniqueSamples.size > MAX_ELEVATION_SAMPLES) {
    elements.elevationTitle.textContent = "ELEVATION SAMPLE LIMIT";
    elements.elevationMessage.textContent = `This network needs ${uniqueSamples.size.toLocaleString()} points; the preview limit is ${MAX_ELEVATION_SAMPLES}. The roads remain exportable, but no elevation estimate was loaded.`;
    return;
  }

  const controller = new AbortController();
  elevationAbortController = controller;
  try {
    const samples = [...uniqueSamples.values()];
    const dmrCandidates = samples.filter((sample) =>
      isWithinDmr5gCoverage([sample.longitude, sample.latitude]) &&
      !elevationCache.has(sample.key)
    );
    let dmrFailure = null;
    for (let index = 0; index < dmrCandidates.length; index += DMR5G_BATCH_SIZE) {
      const batch = dmrCandidates.slice(index, index + DMR5G_BATCH_SIZE);
      try {
        const results = await fetchDmr5gSamples(batch, controller.signal);
        results.forEach((result) => {
          if (result) elevationCache.set(result.key, result);
        });
      } catch (error) {
        if (controller.signal.aborted) throw error;
        dmrFailure = error.message;
        break;
      }
    }

    const glo30Candidates = samples.filter((sample) => !elevationCache.has(sample.key));
    const glo30Result = glo30Candidates.length
      ? await fetchGlo30Samples(glo30Candidates, controller.signal)
      : { results: [], failures: [] };
    glo30Result.results.forEach((result) => {
      if (result) elevationCache.set(result.key, result);
    });

    const glo90Candidates = samples.filter((sample) => !elevationCache.has(sample.key));
    let glo90Failure = null;
    for (let index = 0; index < glo90Candidates.length; index += 100) {
      const batch = glo90Candidates.slice(index, index + 100);
      try {
        const results = await fetchGlo90Samples(batch, controller.signal);
        results.forEach((result) => elevationCache.set(result.key, result));
      } catch (error) {
        if (controller.signal.aborted) throw error;
        glo90Failure = error.message;
        break;
      }
    }

    const samplesWithElevation = samples.map((sample) => ({
      ...sample,
      elevation: elevationCache.get(sample.key) || null
    }));
    const edgeProfiles = edgeSampleKeys.map((keys, index) =>
      buildEdgeElevationProfile(selectedEdges[index], keys, coordinatesByEdge[index])
    );
    const validProfiles = edgeProfiles.filter((profile) => Number.isFinite(profile.estimatedAscentMeters));
    const validProfileCount = validProfiles.length;
    const ascentMeters = validProfiles.reduce((total, profile) => total + profile.estimatedAscentMeters, 0);

    const dmrCount = samplesWithElevation.filter((sample) => sample.elevation && sample.elevation.sourceKey === "dmr5g").length;
    const glo30Count = samplesWithElevation.filter((sample) => sample.elevation && sample.elevation.sourceKey === "glo30").length;
    const glo90Count = samplesWithElevation.filter((sample) => sample.elevation && sample.elevation.sourceKey === "glo90").length;
    const unavailableCount = samples.length - dmrCount - glo30Count - glo90Count;
    const providers = [...new Set(samplesWithElevation
      .filter((sample) => sample.elevation)
      .map((sample) => sample.elevation.sourceKey))]
      .map((sourceKey) => ELEVATION_SOURCES[sourceKey]);
    let quality = "unavailable";
    if (dmrCount > 0 && glo30Count === 0 && glo90Count === 0 && unavailableCount === 0) {
      quality = "high-resolution";
    } else if (glo30Count > 0 && dmrCount === 0 && glo90Count === 0 && unavailableCount === 0) {
      quality = "medium-resolution";
    } else if (dmrCount > 0 || glo30Count > 0) {
      quality = "mixed";
    } else if (glo90Count > 0) {
      quality = "low-resolution";
    }
    const warnings = [];
    if (glo30Count > 0) {
      warnings.push("GLO-30 is a 30 m surface model that includes vegetation and buildings, not bare-earth terrain.");
    }
    if (glo90Count > 0) {
      warnings.push("GLO-90 is a 90 m surface model, not bare-earth terrain; it can substantially smooth road gradients and is only a rough estimate, especially outside flat terrain.");
    }
    if (glo30Result.failures.length > 0) {
      warnings.push(`GLO-30 was unavailable for ${glo30Result.failures.length} tile${glo30Result.failures.length === 1 ? "" : "s"}; affected points use GLO-90 where available.`);
    }
    if (unavailableCount > 0) {
      warnings.push(`${unavailableCount} elevation points remain unavailable.`);
    }
    if (dmrFailure) warnings.push(`ČÚZK DMR 5G lookup failed: ${dmrFailure}`);
    if (glo90Failure) warnings.push(`Open-Meteo GLO-90 lookup failed: ${glo90Failure}`);

    elevationReport = {
      signature,
      sampledAt: new Date().toISOString(),
      samples: samplesWithElevation.map((sample) => ({
        latitude: sample.latitude,
        longitude: sample.longitude,
        elevationMeters: sample.elevation ? sample.elevation.elevationMeters : null,
        source: sample.elevation ? sample.elevation.sourceKey : null,
        resolutionMeters: sample.elevation ? sample.elevation.resolutionMeters : null,
        verticalDatum: sample.elevation ? sample.elevation.verticalDatum : null
      })),
      edgeProfiles,
      providers,
      quality,
      warnings,
      ascentMeters: validProfileCount > 0 ? ascentMeters : null
    };
    if (quality === "high-resolution") {
      elements.elevationTitle.textContent = "HIGH-RES · ČÚZK DMR 5G";
      elements.elevationMessage.textContent = `${dmrCount} points sampled at about 50 m spacing from ČÚZK DMR 5G (2 m, Bpv; CC BY 4.0). The source reports height error of 0.18 m on open terrain and 0.3 m in forest; laser data dates from 2009-2013.`;
    } else if (quality === "mixed") {
      elements.elevationTitle.textContent = "MIXED · MULTIPLE SOURCES";
      elements.elevationMessage.textContent = `${dmrCount} points use ČÚZK DMR 5G (2 m), ${glo30Count} use Copernicus GLO-30 (30 m), and ${glo90Count} use GLO-90 (90 m). Ascent omits transitions between different sources. ${warnings.join(" ")}`;
    } else if (quality === "medium-resolution") {
      elements.elevationTitle.textContent = "30 M · COPERNICUS GLO-30";
      elements.elevationMessage.textContent = `${glo30Count} points use Copernicus GLO-30 Public (30 m) at about 50 m sample spacing. It is a surface model, not bare-earth terrain; road gradients may still be inaccurate. ${warnings.join(" ")}`;
    } else if (quality === "low-resolution") {
      elements.elevationTitle.textContent = "LOW-RES · COPERNICUS GLO-90";
      elements.elevationMessage.textContent = `${glo90Count} points use Copernicus GLO-90 (90 m) via Open-Meteo, sampled at about 50 m spacing. Estimated ascent: ${validProfileCount ? `${Math.round(ascentMeters).toLocaleString()} m` : "unavailable"}. ${warnings.join(" ")}`;
    } else {
      elements.elevationTitle.textContent = "ELEVATION UNAVAILABLE";
      elements.elevationMessage.textContent = `No elevation samples could be loaded. Roads can still be exported, but gradients are unknown. ${warnings.join(" ")}`;
    }
    updateSelectionSummaryElevation();
  } catch (error) {
    if (error.name === "AbortError") return;
    elements.elevationTitle.textContent = "ELEVATION UNAVAILABLE";
    elements.elevationMessage.textContent = `Could not load elevation data: ${error.message} Roads can still be exported, but gradients are unknown.`;
    updateSelectionSummaryElevation();
  } finally {
    if (elevationAbortController === controller) elevationAbortController = null;
  }
}

function updateSelectionSummaryElevation() {
  if (elevationReport &&
      elevationReport.signature === selectionSignature() &&
      Number.isFinite(elevationReport.ascentMeters)) {
    elements.summaryElevation.textContent = Math.round(elevationReport.ascentMeters).toLocaleString();
  } else {
    elements.summaryElevation.textContent = "—";
  }
}

function lineLengthMeters(coordinates) {
  let length = 0;
  for (let index = 1; index < coordinates.length; index += 1) {
    length += haversineMeters(
      coordinates[index - 1][1],
      coordinates[index - 1][0],
      coordinates[index][1],
      coordinates[index][0]
    );
  }
  return length;
}

function haversineMeters(latitude1, longitude1, latitude2, longitude2) {
  const radians = Math.PI / 180;
  const deltaLatitude = (latitude2 - latitude1) * radians;
  const deltaLongitude = (longitude2 - longitude1) * radians;
  const first = Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(latitude1 * radians) * Math.cos(latitude2 * radians) *
    Math.sin(deltaLongitude / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(first), Math.sqrt(1 - first));
}

function routeExportData() {
  const distanceMeters = selectedEdges.reduce((total, feature) =>
    total + lineLengthMeters(feature.geometry.coordinates), 0);
  const hasCurrentElevation = elevationReport &&
    elevationReport.signature === selectionSignature();

  return {
    type: "FeatureCollection",
    format: "anyroad-route",
    schemaVersion: 1,
    routeId: createId(),
    createdAt: new Date().toISOString(),
    routeType: currentMode === "loop" ? "loop" : "connected-network",
    selection: {
      connected: true,
      closedLoop: isClosedLoop(),
      edgeCount: selectedEdges.length,
      junctionCount: selectedNodes().size
    },
    sources: {
      roads: {
        provider: "OpenStreetMap",
        service: "Overpass API",
        endpoint: roadsEndpoint,
        retrievedAt: roadsRetrievedAt,
        osmDataTimestamp: osmBaseTimestamp,
        queries: roadSourceSnapshots.map(({ endpoint, retrievedAt, osmDataTimestamp, segmentCount }) => ({
          endpoint,
          retrievedAt,
          osmDataTimestamp,
          segmentCount
        })),
        attribution: "© OpenStreetMap contributors",
        license: "ODbL"
      },
      elevation: hasCurrentElevation
        ? {
          providers: elevationReport.providers,
          quality: elevationReport.quality,
          warnings: elevationReport.warnings,
          sampledAt: elevationReport.sampledAt
        }
        : {
          provider: null,
          dataset: null,
          resolutionMeters: null,
          quality: "unavailable",
          warning: "No elevation profile was loaded. Road geometry remains available, but gradients are unknown."
        }
    },
    metrics: {
      roadDistanceMeters: Math.round(distanceMeters),
      estimatedAscentMeters: hasCurrentElevation && Number.isFinite(elevationReport.ascentMeters)
        ? Math.round(elevationReport.ascentMeters)
        : null
    },
    elevationSamples: hasCurrentElevation ? elevationReport.samples : [],
    elevationProfiles: hasCurrentElevation ? elevationReport.edgeProfiles : [],
    features: selectedEdges.map((feature, index) => ({
      ...feature,
      properties: { ...feature.properties, selectionOrder: index + 1 }
    }))
  };
}

function selectedRegionBounds() {
  const coordinates = selectedEdges.flatMap((feature) => feature.geometry.coordinates);
  const bounds = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  coordinates.forEach((coordinate) => {
    bounds.west = Math.min(bounds.west, coordinate[0]);
    bounds.east = Math.max(bounds.east, coordinate[0]);
    bounds.south = Math.min(bounds.south, coordinate[1]);
    bounds.north = Math.max(bounds.north, coordinate[1]);
  });
  return bounds;
}

function createCoverageRequest() {
  return {
    requestType: "higher-resolution-elevation-coverage",
    createdAt: new Date().toISOString(),
    region: selectedRegionBounds(),
    selectedRoadSegments: selectedEdges.length,
    roadsRetrievedAt,
    currentFallback: "Copernicus GLO-30 Public (30 m) where tiles are available, otherwise GLO-90 (90 m)",
    currentElevationQuality: elevationReport && elevationReport.signature === selectionSignature()
      ? elevationReport.quality
      : "not-loaded",
    currentElevationSources: elevationReport && elevationReport.signature === selectionSignature()
      ? elevationReport.providers.map((source) => source.dataset)
      : [],
    requestedData: "Higher-resolution bare-earth elevation than the current source, or regional coverage where only Copernicus GLO-90 is available; assess Czech DMR 5G where applicable.",
    note: "Prepared locally by the AnyRoad preview. Attach this file to a support ticket; it is not submitted automatically."
  };
}

function createId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
  return `route-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function downloadJSON(filename, value) {
  const contentType = filename.endsWith(".geojson") ? "application/geo+json" : "application/json";
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportRoute() {
  if (selectedEdges.length === 0) {
    showToast("Select roads before exporting.");
    return;
  }
  if (currentMode === "loop" && !isClosedLoop()) {
    showToast("Close the loop before exporting, or switch to Ride network for an open network.");
    return;
  }
  downloadJSON("anyroad-route.geojson", routeExportData());
  showToast("Route data exported as GeoJSON with road and elevation source metadata.");
}

function prepareElevationRequest() {
  if (selectedEdges.length === 0) return;
  downloadJSON("anyroad-elevation-request.json", createCoverageRequest());
  showToast("Coverage request saved. Attach the JSON file to a support ticket; this preview does not submit tickets.");
}

function setMode(mode) {
  if (mode === "loop" && currentMode !== "loop" &&
      [...selectedNodeDegrees().values()].some((degree) => degree > 2)) {
    showToast("This selection has branches and cannot form one loop. Keep Ride network selected or clear the selection first.");
  }
  currentMode = mode;
  elements.modeButtons.forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  elements.mapStage.classList.toggle("open-mode", mode === "open");
  updateSelection();
}

function bindControls() {
  elements.loadRoads.addEventListener("click", loadRoadsInView);
  elements.undoSegment.addEventListener("click", () => {
    const lastEdge = selectedEdges.pop();
    if (!lastEdge) return;
    selectedEdgeIds.delete(lastEdge.id);
    updateSelection();
    setRoadStatus(`${selectedEdges.length} road segment${selectedEdges.length === 1 ? "" : "s"} selected.`);
  });
  elements.clearRoute.addEventListener("click", clearSelection);
  elements.requestElevation.addEventListener("click", prepareElevationRequest);
  elements.exportRoute.addEventListener("click", exportRoute);
  elements.exportRouteFooter.addEventListener("click", exportRoute);
  elements.modeButtons.forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });
  document.querySelector("#recenter-map").addEventListener("click", () => {
    if (map) map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  });
  document.querySelector("#connect-devices").addEventListener("click", () => {
    showToast("Pair sensors in the ride app on your Apple TV or other ride device. This web planner does not connect to hardware.");
  });
}

bindControls();
initMap();
