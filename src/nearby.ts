export interface Coordinates {
  lat: number;
  lng: number;
}

export const nearbyRadiusMeters = 5000;
const earthRadiusMeters = 6371000;
const radians = Math.PI / 180;

export function distanceMeters(from: Coordinates, to: Coordinates) {
  const halfLat = (to.lat - from.lat) * radians / 2;
  const halfLng = (to.lng - from.lng) * radians / 2;
  const haversine = Math.sin(halfLat) ** 2
    + Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin(halfLng) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.sqrt(Math.min(1, haversine)));
}
