/**
 * Hand-placed CN stations and sidings that are not in STATION_GEO or the places gazetteer (Unit Map only).
 * Coordinates are approximate (town / siding level, about ±10 km). Stations nobody has placed yet still
 * fall back to their province / state, and a planner can place them on the map (Unit Map → Place).
 */
export const STATION_EXTRA = {
  // West
  'CALLOGPARAB': [51.1, -113.88],   // Calgary Logistics Park (Conrich)
  'GREENSHIEAB': [52.74, -110.87],  // Greenshields
  'HARGWEN AB': [53.47, -117.22],
  'DALEHURSTAB': [53.5, -117.1],
  'DEVONA AB': [53.09, -117.88],
  'GEIKIE AB': [52.86, -118.33],
  'EVANSBURGAB': [53.6, -114.98],
  'REDPASJCTBC': [52.98, -119.0],   // Red Pass Junction
  'BLURIVER BC': [52.11, -119.3],   // Blue River
  'MESSITER BC': [51.85, -119.24],
  'MCLURE BC': [51.05, -120.23],
  'VINSULLA BC': [50.91, -120.24],
  'BOSBAR BC': [49.87, -121.44],    // Boston Bar
  'MOOJAW SK': [50.39, -105.53],    // Moose Jaw
  'YOUNG SK': [51.77, -105.75],
  'QUINTON SK': [51.38, -104.45],
  'WATTSVIEWMB': [51.73, -101.43],
  'GREGG MB': [49.98, -99.62],
  // East
  'MALACHI ON': [49.83, -95.33],
  'HILLSPORTON': [49.42, -85.6],    // Hillsport
  'JORDAN ON': [43.15, -79.37],
  // South
  'LUBLIN WI': [45.07, -90.72],
  'TAYLOR WI': [44.32, -91.12],
  'OTTO IL': [41.1, -87.85],
  'CYNTHIA MS': [32.4, -90.25],
  'YETTER IA': [42.32, -94.83]
};
