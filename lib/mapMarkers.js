import { isValidCoordinate, pickupKey } from './pickupLocations';
import { straightLineMeters } from './routing';

// What the Map tab draws for the rides on the board (final submission).
//
// Only real posted rides become markers: one marker per pickup spot, placed
// at the ride's saved pickup coordinates. A ride without a valid pickup is
// left off the map (it is still on Home), and the Map tab says how many.
// The preset campus landmarks are NOT drawn as markers of their own any
// more; they stay as choices in the ride form (lib/pickupLocations.js).
//
// Decluttering: rides from the same spot share one marker, and so do spots
// closer together than MARKER_MERGE_METERS, so two markers never sit on top
// of each other. Every preset landmark is at least ~100 m from the next, so
// only near-duplicate saved coordinates are ever merged.

// Spots closer than this share one marker.
export const MARKER_MERGE_METERS = 40;

// Stacking order: an open ride draws above a full one, and the selected
// marker above everything, so it is never hidden behind a neighbour.
export const MARKER_Z_INDEX = { full: 1, available: 2, selected: 10 };

// Whether a ride has a pickup the map can draw.
export function hasMappablePickup(ride) {
  return Boolean(
    ride && ride.pickup && isValidCoordinate(ride.pickup.latitude, ride.pickup.longitude)
  );
}

// Groups rides into map spots, in the order the rides arrive:
//   { key, label, labels, coordinate, rides, isFull }
// `labels` lists each distinct pickup name in the spot (more than one only
// when nearby spots were merged). `isFull` is true when no ride in the spot
// has a seat left. Rides without a mappable pickup are skipped. The rides
// passed in are never changed.
export function groupRidesBySpot(rides, mergeMeters = MARKER_MERGE_METERS) {
  const spots = [];
  for (const ride of rides) {
    if (!hasMappablePickup(ride)) continue;
    const coordinate = { latitude: ride.pickup.latitude, longitude: ride.pickup.longitude };
    const key = pickupKey(coordinate);
    let spot =
      spots.find((s) => s.key === key) ||
      spots.find((s) => straightLineMeters(s.coordinate, coordinate) < mergeMeters);
    if (!spot) {
      spot = { key, label: ride.pickup.label, labels: [], coordinate, rides: [] };
      spots.push(spot);
    }
    spot.rides.push(ride);
    if (!spot.labels.includes(ride.pickup.label)) {
      spot.labels.push(ride.pickup.label);
    }
  }
  return spots.map((spot) => ({
    ...spot,
    isFull: spot.rides.every((ride) => ride.seats === 0),
  }));
}

// How many rides can't be shown on the map (no valid pickup).
export function countOffMapRides(rides) {
  return rides.filter((ride) => !hasMappablePickup(ride)).length;
}

// 'selected', 'full' or 'available': which look a spot's marker gets.
export function getSpotMarkerState(spot, selectedKey) {
  if (spot.key === selectedKey) return 'selected';
  return spot.isFull ? 'full' : 'available';
}

// The marker's screen-reader label, e.g. "Fondren Library: 2 rides, full".
// Gray and blue differ only by color, so "full" is always said out loud.
export function spotAccessibilityLabel(spot) {
  const count = spot.rides.length;
  return `${spot.label}: ${count} ride${count === 1 ? '' : 's'}${spot.isFull ? ', full' : ''}`;
}

// Where a coordinate falls inside a map region, as fractions of the map's
// width (x, 0 = left edge) and height (y, 0 = top edge). Plain linear
// interpolation: across a campus-sized region the Mercator stretch is far
// smaller than a marker.
export function regionFraction(region, coordinate) {
  const top = region.latitude + region.latitudeDelta / 2;
  const left = region.longitude - region.longitudeDelta / 2;
  return {
    x: (coordinate.longitude - left) / region.longitudeDelta,
    y: (top - coordinate.latitude) / region.latitudeDelta,
  };
}

// The region to move to so a marker at `coordinate` stays visible above a
// card covering the bottom `cardHeight` pixels of a `mapWidth` × `mapHeight`
// map, or null when it is already visible and nothing needs to move. The
// zoom never changes. `markerHeight` is how far the marker rises above its
// point; `topInset` is the space taken by the overlays at the top.
export function regionRevealingMarker({
  region,
  coordinate,
  mapWidth,
  mapHeight,
  cardHeight,
  markerHeight = 48,
  topInset = 0,
  sideInset = 24,
}) {
  if (!region || !(mapWidth > 0) || !(mapHeight > 0)) return null;
  const visibleBottom = mapHeight - cardHeight;
  // Too little map left above the card to aim for: leave the map alone.
  if (visibleBottom - topInset < markerHeight + 16) return null;

  const { x, y } = regionFraction(region, coordinate);
  const tipY = y * mapHeight;
  const tipX = x * mapWidth;
  const fitsVertically = tipY - markerHeight >= topInset && tipY <= visibleBottom - 8;
  const fitsHorizontally = tipX >= sideInset && tipX <= mapWidth - sideInset;
  if (fitsVertically && fitsHorizontally) return null;

  // Put the marker's middle at the middle of the uncovered area.
  const targetTipY = (topInset + visibleBottom) / 2 + markerHeight / 2;
  const latitude =
    coordinate.latitude + region.latitudeDelta * (targetTipY / mapHeight) - region.latitudeDelta / 2;
  return {
    ...region,
    latitude,
    longitude: fitsHorizontally ? region.longitude : coordinate.longitude,
  };
}
