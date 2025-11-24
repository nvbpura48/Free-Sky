// === MAP SETUP ===
const map = L.map('map').setView([40, -95], 4); // North America view
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);

// === AIRCRAFT MARKER ===
const planeIcon = L.icon({
  iconUrl: "https://cdn-icons-png.flaticon.com/512/7893/7893979.png", // simple plane icon
  iconSize: [32, 32], // size in pixels
  iconAnchor: [16, 16] // center the icon
});

let planeMarker = null; // will hold the moving marker

// UI elements
const el = (id) => document.getElementById(id);
const controls = {
  fl: el('fl'),
  speed: el('speed'),
  fuelRate: el('fuelRate'),
  tcrit: el('tcrit'),
  rhcrit: el('rhcrit'),
  time: el('time'),
  play: el('play'),
  pause: el('pause'),
  reset: el('reset'),
  weight: el('weight'),
  showWeather: el('showWeather'),
  showContrail: el('showContrail'),
  showRoutes: el('showRoutes'),
  fuelNormal: el('fuelNormal'),
  fuelFuel: el('fuelFuel'),
  fuelClimate: el('fuelClimate'),
  impactNormal: el('impactNormal'),
  impactFuel: el('impactFuel'),
  impactClimate: el('impactClimate'),
  jNormal: el('jNormal'),
  jFuel: el('jFuel'),
  jClimate: el('jClimate'),
  optimalName: el('optimalName'),
};

// === MOCK ROUTES ===
// Three routes between similar endpoints (e.g., DEN -> JFK area)
const normalRoute = [
  [39.856, -104.673], // Denver
  [41.0, -95.0],
  [42.2, -86.0],
  [41.5, -78.0],
  [40.641, -73.778],  // JFK
];
const fuelRoute = [
  [39.856, -104.673],
  [40.7, -96.5],
  [41.6, -88.0],
  [41.2, -80.0],
  [40.641, -73.778],
];
const climateRoute = [
  [39.856, -104.673],
  [43.0, -101.0], // northern detour
  [44.0, -92.0],
  [43.2, -83.0],
  [40.641, -73.778],
];

const routes = [
  { name: 'Normal', coords: normalRoute, color: '#3b82f6' },
  { name: 'Fuel-saving', coords: fuelRoute, color: '#10b981' },
  { name: 'Climate-friendly', coords: climateRoute, color: '#f59e0b' },
];

// Draw polylines
function drawRoute(route, style = {}) {
  const poly = L.polyline(route.coords, {
    color: style.color || route.color,
    weight: style.weight || 5,
    opacity: style.opacity || 0.9
  }).addTo(map);

    // Find midpoint of route
  const midIndex = Math.floor(route.coords.length / 2);
  const midPoint = route.coords[midIndex];

    // Place a marker with a permanent tooltip
  L.marker(midPoint, { opacity: 0 })  // invisible marker
  .addTo(map)
  .bindTooltip(route.name, {
    permanent: true,
    direction: 'center',
    className: 'route-label'
  });
  return poly;}
const routeLayers = routes.map(r => drawRoute(r));

// === SIMPLE GEO UTILS ===
function toRad(x) { return x * Math.PI / 180; }
function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371; // km
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function totalDistance(routeCoords) {
  let d = 0;
  for (let i = 0; i < routeCoords.length - 1; i++) {
    const [lat1, lon1] = routeCoords[i];
    const [lat2, lon2] = routeCoords[i+1];
    d += haversine(lat1, lon1, lat2, lon2);
  }
  return d; // km
}

// Sample points every ~10 km for risk/impact calc
function sampleRoute(routeCoords, stepKm = 10) {
  const samples = [];
  for (let i = 0; i < routeCoords.length - 1; i++) {
    const [lat1, lon1] = routeCoords[i];
    const [lat2, lon2] = routeCoords[i+1];
    const segDist = haversine(lat1, lon1, lat2, lon2);
    const n = Math.max(1, Math.floor(segDist / stepKm));
    for (let j = 0; j <= n; j++) {
      const t = j / n;
      const lat = lat1 + (lat2 - lat1) * t;
      const lon = lon1 + (lon2 - lon1) * t;
      samples.push({ lat, lon, length_km: segDist / n });
    }
  }
  return samples;
}

// === MOCK WEATHER FUNCTIONS ===
// These create changing values over space and time (not real data)
function tempAt(lat, lon, fl, minutes) {
  // Base cold at high alt (~ -50 C), plus waves that move with time
  return -50 + 10 * Math.sin(lat * 0.12 + minutes * 0.03) + 5 * Math.cos(lon * 0.1);
}
function rhiAt(lat, lon, fl, minutes) {
  // Humidity wrt ice oscillates; >100 means supersaturated
  return 85 + 30 * Math.cos(lon * 0.15 + minutes * 0.02) + 10 * Math.sin(lat * 0.1);
}
function windAt(lat, lon, fl, minutes) {
  // Not used for calculations in this demo
  return { u: 20, v: -10 };
}

// === CONTRAIL RISK ===
function contrailRisk(lat, lon, fl, minutes, tcrit, rhcrit) {
  const T = tempAt(lat, lon, fl, minutes);
  const RHi = rhiAt(lat, lon, fl, minutes);
  // Scores increase when T is below tcrit and RHi is above rhcrit
  const tempScore = Math.min(1, Math.max(0, (tcrit - T) / 10));    // stronger when colder than tcrit
  const rhiScore  = Math.min(1, Math.max(0, (RHi - rhcrit) / 20));  // stronger when more supersaturated
  const score = Math.max(0, Math.min(1, 0.6 * tempScore + 0.4 * rhiScore));
  return { T, RHi, score };
}

// Color based on risk score
function riskColor(score) {
  if (score < 0.33) return '#22c55e';    // green
  if (score < 0.66) return '#fde047';    // yellow
  return '#ef4444';                      // red
}

// === TIME AND AIRCRAFT ===
let playing = false;
let timerId = null;
function currentSettings() {
  return {
    fl: Number(controls.fl.value),
    speedKt: Number(controls.speed.value),
    fuelKgPerKm: Number(controls.fuelRate.value),
    tcrit: Number(controls.tcrit.value),
    rhcrit: Number(controls.rhcrit.value),
    minutes: Number(controls.time.value),
    weight: Number(controls.weight.value) / 100
  };
}

// Position along route at time t, assuming constant speed and straight sequence
function positionAlong(routeCoords, speedKt, minutes) {
  const speedKmMin = speedKt * 1.852 / 60; // knots to km/min
  const travelKm = speedKmMin * minutes;
  let acc = 0;
  for (let i = 0; i < routeCoords.length - 1; i++) {
    const [lat1, lon1] = routeCoords[i];
    const [lat2, lon2] = routeCoords[i+1];
    const seg = haversine(lat1, lon1, lat2, lon2);
    if (acc + seg >= travelKm) {
      const t = (travelKm - acc) / seg;
      const lat = lat1 + (lat2 - lat1) * t;
      const lon = lon1 + (lon2 - lon1) * t;
      return { lat, lon, index: i, tSeg: t };
    }
    acc += seg;
  }
  // If past destination, return last point
  const last = routeCoords[routeCoords.length - 1];
  return { lat: last[0], lon: last[1], index: routeCoords.length - 2, tSeg: 1 };
}

// === ROUTE METRICS ===
function routeFuel(routeCoords, fuelKgPerKm) {
  return Math.round(totalDistance(routeCoords) * fuelKgPerKm);
}
function routeContrailImpact(routeCoords, fl, minutes, tcrit, rhcrit) {
  const samples = sampleRoute(routeCoords, 10);
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const t = minutes + i * 1; // future minutes ahead as we move along
    const { score } = contrailRisk(s.lat, s.lon, fl, t, tcrit, rhcrit);
    sum += score * s.length_km;
  }
  return Math.round(sum); // abstract units
}
function optimalRoute(routes, settings) {
  const fuels = routes.map(r => routeFuel(r.coords, settings.fuelKgPerKm));
  const impacts = routes.map(r => routeContrailImpact(r.coords, settings.fl, settings.minutes, settings.tcrit, settings.rhcrit));
  const Fmax = Math.max(...fuels), Cmax = Math.max(...impacts);
  const J = routes.map((r, i) => (1 - settings.weight) * (fuels[i] / Fmax) + settings.weight * (impacts[i] / Cmax));
  const bestIndex = J.indexOf(Math.min(...J));
  return {
    bestIndex,
    fuels, impacts, J: J.map(x => Number(x.toFixed(3)))
  };
}

// === DRAWING AND UPDATES ===
function updateRoutes() {
  const s = currentSettings();
  // Update polylines color by risk along segments near the "minutes ahead" window
  routes.forEach((r, idx) => {
    // Rebuild colored segments
    if (routeLayers[idx]) {
      routeLayers[idx].remove();
    }
    const colored = [];
    for (let i = 0; i < r.coords.length - 1; i++) {
      const p1 = r.coords[i], p2 = r.coords[i+1];
      // Sample 5 points along each segment to color by average risk
      let avg = 0;
      for (let j = 0; j <= 4; j++) {
        const t = j / 4;
        const lat = p1[0] + (p2[0] - p1[0]) * t;
        const lon = p1[1] + (p2[1] - p1[1]) * t;
        const { score } = contrailRisk(lat, lon, s.fl, s.minutes + j, s.tcrit, s.rhcrit);
        avg += score;
      }
      avg /= 5;
      const seg = L.polyline([p1, p2], { color: riskColor(avg), weight: 6, opacity: 0.9 });
      colored.push(seg);
      seg.addTo(map);
    }
    // Keep a simple invisible holder to remove later
    routeLayers[idx] = L.featureGroup(colored).addTo(map);
  });

  // Show/hide routes layer
  routeLayers.forEach(l => {
    if (controls.showRoutes.checked) {
      l.addTo(map);
    } else {
      map.removeLayer(l);
    }
  });

  // Update metrics and optimal route display
  const opt = optimalRoute(routes, s);
  // === Update aircraft marker ===
  const bestRoute = routes[opt.bestIndex];
  const pos = positionAlong(bestRoute.coords, s.speedKt, s.minutes);

  if (planeMarker) {
    planeMarker.setLatLng([pos.lat, pos.lon]);
} else {
    planeMarker = L.marker([pos.lat, pos.lon], { icon: planeIcon }).addTo(map);
}
  controls.fuelNormal.textContent   = opt.fuels[0];
  controls.fuelFuel.textContent     = opt.fuels[1];
  controls.fuelClimate.textContent  = opt.fuels[2];
  controls.impactNormal.textContent = opt.impacts[0];
  controls.impactFuel.textContent   = opt.impacts[1];
  controls.impactClimate.textContent= opt.impacts[2];
  controls.jNormal.textContent      = opt.J[0];
  controls.jFuel.textContent        = opt.J[1];
  controls.jClimate.textContent     = opt.J[2];
  controls.optimalName.textContent  = routes[opt.bestIndex].name;
}

// Simple weather/contrail overlay: draw small circles to suggest fields
let weatherDots = [];
function updateOverlays() {
  const s = currentSettings();
  // Clear old dots
  weatherDots.forEach(d => map.removeLayer(d));
  weatherDots = [];
  if (!controls.showWeather.checked && !controls.showContrail.checked) return;

  // Create a grid of points over the map view
  const bounds = map.getBounds();
  const step = 4; // degrees
  for (let lat = Math.floor(bounds.getSouth()); lat <= Math.ceil(bounds.getNorth()); lat += step) {
    for (let lon = Math.floor(bounds.getWest()); lon <= Math.ceil(bounds.getEast()); lon += step) {
      const { T, RHi, score } = contrailRisk(lat, lon, s.fl, s.minutes, s.tcrit, s.rhcrit);
      const color = controls.showContrail.checked ? riskColor(score) : '#888';
      const radius = controls.showWeather.checked ? 4 + Math.max(0, (100 - Math.abs(T - s.tcrit))) / 10 : 3;
      const dot = L.circleMarker([lat, lon], {
        color: color,
        radius: radius,
        opacity: 0.8,
        weight: 1,
        fillOpacity: 0.3
      }).bindTooltip(`Lat ${lat}, Lon ${lon}
Temp: ${T.toFixed(1)} °C
RHi: ${RHi.toFixed(0)} %
Risk: ${score.toFixed(2)}`);
      dot.addTo(map);
      weatherDots.push(dot);
    }
  }
}

// === PLAY CONTROLS ===
function tick() {
  const max = Number(controls.time.max);
  let t = Number(controls.time.value);
  t = (t + 1) % (max + 1);
  controls.time.value = t;
  updateRoutes();
  updateOverlays();
}
controls.play.addEventListener('click', () => {
  if (!playing) {
    playing = true;
    timerId = setInterval(tick, 500); // advance every 0.5s
  }
});
controls.pause.addEventListener('click', () => {
  playing = false;
  clearInterval(timerId);
});
controls.reset.addEventListener('click', () => {
  controls.time.value = 0;
  updateRoutes();
  updateOverlays();
});

// Update on input changes
['fl','speed','fuelRate','tcrit','rhcrit','time','weight','showWeather','showContrail','showRoutes']
  .forEach(id => controls[id].addEventListener('input', () => { updateRoutes(); updateOverlays(); }));

// Initial render
updateRoutes();
updateOverlays();

// Fit map to routes
const allCoords = [...normalRoute, ...fuelRoute, ...climateRoute];
map.fitBounds(L.polyline(allCoords).getBounds());