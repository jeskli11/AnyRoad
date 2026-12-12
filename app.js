const routes = [
  {
    id: "sellaronda",
    name: "Sellaronda",
    subtitle: "Four legendary passes. One unforgettable loop.",
    location: "Dolomites, Italy",
    category: "CLASSIC LOOP",
    distance: "53.2",
    climb: "1,637",
    duration: "2:10",
    type: "Alpine loop",
    path: "M5 18c5-1 5-11 11-11 4 0 5 5 9 5s5-5 9-5 7 3 7 7-4 7-9 7-7-3-10-3-5 5-9 5-8 0-8-6Z"
  },
  {
    id: "passo-giau",
    name: "Passo Giau",
    subtitle: "A quiet climb through the heart of the Dolomites.",
    location: "Cortina d’Ampezzo, Italy",
    category: "MOUNTAIN CLIMB",
    distance: "29.8",
    climb: "1,086",
    duration: "1:22",
    type: "Out and back",
    path: "M7 25c7-2 3-14 11-17s8 13 15 13 5-9 9-11"
  },
  {
    id: "val-gardena",
    name: "Val Gardena",
    subtitle: "A rolling valley route beneath the limestone peaks.",
    location: "Val Gardena, Italy",
    category: "VALLEY RIDE",
    distance: "38.4",
    climb: "842",
    duration: "1:36",
    type: "Point to point",
    path: "M6 9c5 0 7 14 13 14s4-12 10-12 5 8 11 8"
  },
  {
    id: "lake-garda",
    name: "Lake Garda North",
    subtitle: "Lakeside roads with a little mountain grit.",
    location: "Lake Garda, Italy",
    category: "SCENIC LOOP",
    distance: "46.7",
    climb: "963",
    duration: "1:52",
    type: "Coastal loop",
    path: "M5 9c6-4 8 9 14 9s6-12 12-10 6 13 10 13"
  }
];

const elements = {
  routeList: document.querySelector("#route-list"),
  modeButtons: [...document.querySelectorAll(".mode-button")],
  routeLines: [...document.querySelectorAll(".route-line")],
  junctions: [...document.querySelectorAll(".junction")],
  mapStage: document.querySelector(".map-stage"),
  summaryName: document.querySelector("#summary-name"),
  summaryDescription: document.querySelector("#summary-description"),
  summaryCategory: document.querySelector("#summary-category"),
  summaryDistance: document.querySelector("#summary-distance"),
  summaryElevation: document.querySelector("#summary-elevation"),
  summaryDuration: document.querySelector("#summary-duration"),
  mapLocation: document.querySelector("#map-location"),
  mapCaption: document.querySelector("#map-caption-text"),
  barRouteName: document.querySelector("#bar-route-name"),
  barRouteDetail: document.querySelector("#bar-route-detail"),
  routeListHeading: document.querySelector("#route-list-heading"),
  mapHint: document.querySelector("#map-hint"),
  openRideHint: document.querySelector("#open-ride-hint"),
  toast: document.querySelector("#toast")
};

let selectedRoute = routes[0];
let toastTimeout;

function renderRoutes() {
  elements.routeList.innerHTML = routes.map((route) => `
    <button class="route-card${route.id === selectedRoute.id ? " is-selected" : ""}" type="button" data-route="${route.id}" aria-pressed="${route.id === selectedRoute.id}">
      <span class="route-thumb" aria-hidden="true"><svg viewBox="0 0 48 32"><path d="${route.path}"/></svg></span>
      <span class="route-info"><strong>${route.name}</strong><span>${route.type}</span></span>
      <span class="route-distance">${route.distance} km</span>
    </button>
  `).join("");
}

function selectRoute(id) {
  const route = routes.find((candidate) => candidate.id === id);
  if (!route) return;
  selectedRoute = route;
  elements.summaryName.textContent = route.name;
  elements.summaryDescription.textContent = route.subtitle;
  elements.summaryCategory.textContent = route.category;
  elements.summaryDistance.textContent = route.distance;
  elements.summaryElevation.textContent = route.climb;
  elements.summaryDuration.textContent = route.duration;
  elements.mapLocation.textContent = route.location;
  elements.mapCaption.textContent = `${route.name.toUpperCase()} ${route.category === "CLASSIC LOOP" ? "LOOP" : "ROUTE"}`;
  elements.barRouteName.textContent = route.name;
  elements.barRouteDetail.innerHTML = `${route.location} <span class="detail-dot">·</span> ${route.distance} km`;
  elements.routeLines.forEach((line) => line.classList.toggle("is-selected", line.dataset.route === id));
  renderRoutes();
}

function setMode(mode) {
  elements.modeButtons.forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  elements.mapStage.classList.toggle("open-mode", mode === "open");
  elements.routeListHeading.textContent = mode === "loop" ? "FEATURED ROUTES" : "STARTING ROUTE";
  elements.mapHint.hidden = mode === "open";
  elements.openRideHint.hidden = mode !== "open";
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => elements.toast.classList.remove("is-visible"), 3200);
}

elements.routeList.addEventListener("click", (event) => {
  const card = event.target.closest("[data-route]");
  if (card) selectRoute(card.dataset.route);
});

elements.modeButtons.forEach((button) => {
  button.addEventListener("click", () => setMode(button.dataset.mode));
});

elements.junctions.forEach((junction) => {
  const chooseJunction = () => {
    const directions = { north: "North", east: "East", west: "West" };
    showToast(`${directions[junction.dataset.junction]} turn selected. Junction steering will be available when a ride is active.`);
  };
  junction.addEventListener("click", chooseJunction);
  junction.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      chooseJunction();
    }
  });
});

document.querySelector("#connect-devices").addEventListener("click", () => {
  showToast("Pair sensors in the ride app on your Apple TV or other ride device. This web planner does not connect to hardware.");
});

document.querySelector("#start-ride").addEventListener("click", () => {
  showToast("Ride mode is coming next. This preview does not connect a trainer or record a FIT activity.");
});

document.querySelector("#search-roads").addEventListener("click", () => {
  showToast("Map search and custom road selection are not wired up in this preview yet.");
});

document.querySelector("#recenter-map").addEventListener("click", () => {
  showToast(`Map centered on ${selectedRoute.location}.`);
});

elements.routeLines.forEach((line) => {
  line.addEventListener("click", () => {
    const route = routes.find((candidate) => candidate.id === line.dataset.route);
    if (route) selectRoute(route.id);
  });
});

renderRoutes();
selectRoute(selectedRoute.id);
