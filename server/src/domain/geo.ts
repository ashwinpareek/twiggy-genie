// Delivery ETA = kitchen prep time + travel time over road distance.

export const RIDER_KMPH = 18;       // city traffic average
export const ROAD_FACTOR = 1.35;    // roads are longer than a straight line
export const PICKUP_BUFFER_MIN = 4; // rider handover at the restaurant
export const MAX_DELIVERY_KM = 12;

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function roadKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  return haversineKm(aLat, aLng, bLat, bLng) * ROAD_FACTOR;
}

export function travelMin(km: number): number {
  return Math.ceil((km / RIDER_KMPH) * 60) + PICKUP_BUFFER_MIN;
}

export function eta(prepMin: number, km: number) {
  const travel = travelMin(km);
  return { prep_min: prepMin, travel_min: travel, eta_min: prepMin + travel, distance_km: Math.round(km * 10) / 10 };
}

// City centres, used when a user has no exact coordinates.
export const CITY_CENTERS: Record<string, [number, number]> = {
  bengaluru: [12.9716, 77.5946],
  bangalore: [12.9716, 77.5946],
  mumbai: [19.076, 72.8777],
  delhi: [28.6139, 77.209],
  'new delhi': [28.6139, 77.209],
  hyderabad: [17.385, 78.4867],
  chennai: [13.0827, 80.2707],
  pune: [18.5204, 73.8567],
  kolkata: [22.5726, 88.3639],
  ahmedabad: [23.0225, 72.5714],
  gurugram: [28.4595, 77.0266],
  noida: [28.5355, 77.391],
};

export function canonicalCity(city: string): string {
  const c = city.trim().toLowerCase();
  if (c === 'bangalore') return 'bengaluru';
  if (c === 'new delhi') return 'delhi';
  return c;
}

// Opening hours are stored as minutes after midnight IST.
export function istMinutesNow(now = new Date()): number {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function isOpenNow(r: { is_open: boolean; opens_at: number; closes_at: number }, now = new Date()): boolean {
  if (!r.is_open) return false;
  const m = istMinutesNow(now);
  if (r.opens_at === r.closes_at) return true;
  return r.opens_at < r.closes_at ? m >= r.opens_at && m < r.closes_at : m >= r.opens_at || m < r.closes_at;
}

export function fmtMinutes(m: number): string {
  const h = Math.floor(m / 60) % 24;
  const mm = m % 60;
  const ap = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${ap}`;
}
