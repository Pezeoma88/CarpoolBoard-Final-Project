import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import Ionicons from '@react-native-vector-icons/ionicons';
import AppButton from '../components/AppButton';
import Avatar from '../components/Avatar';
import Badge from '../components/Badge';
import Notice from '../components/Notice';
import RideSpotMarker, { RIDE_MARKER_HEIGHT, markerColorFor } from '../components/RideSpotMarker';
import RouteLine from '../components/RouteLine';
import ScreenHeader from '../components/ScreenHeader';
import { SMU_MAP_REGION, isSamePickup } from '../lib/pickupLocations';
import {
  countOffMapRides,
  getSpotMarkerState,
  groupRidesBySpot,
  regionRevealingMarker,
  spotAccessibilityLabel,
} from '../lib/mapMarkers';
import { MAP_MAX_ZOOM_LEVEL, ZOOM_IN_FACTOR, ZOOM_OUT_FACTOR, zoomRegion } from '../lib/mapZoom';
import {
  fetchDrivingRoute,
  formatDriveTime,
  formatMiles,
  straightLineMeters,
} from '../lib/routing';
import { useReduceMotion } from '../lib/useAccessibility';
import {
  colors,
  createThemedStyles,
  getColorScheme,
  gutter,
  radius,
  shadow,
  spacing,
  typography,
} from '../theme/theme';

// Map tab: the rides on the board, shown as markers at their pickup spots
// around the SMU campus. Rides leaving from the same spot share one marker;
// tapping it opens a card listing them, each with a button to open its Ride
// Details. Markers are blue while a ride there has a seat, gray when every
// ride there is full, and teal for the selected spot (lib/mapMarkers.js,
// components/RideSpotMarker.js). The selected marker is drawn above the
// others, and the map pans, when needed, so the card never hides it.
//
// Only posted rides are drawn. The preset campus landmarks are offered in
// the ride form, not drawn here, so nothing on the map looks like a ride
// that doesn't exist.
//
// The map only shows where RIDES leave from. It never asks for, or shows,
// the user's own location. A ride with no pickup spot isn't on the map (it
// is still on the Home board), and the note at the top says how many.
//
// Route view: a ride with both a pickup spot and a mapped destination has a
// View Route button. It shows just that ride's two pins and the driving
// route between them (from OSRM, see lib/routing.js). If the route can't be
// loaded, a dashed straight line is drawn instead and labeled as NOT being
// driving directions, with no drive time. Destinations are only ever the
// preset the driver picked: nothing is worked out from the typed text.
//
// Web (the browser demo): react-native-maps has no web map, so the spots
// are listed instead, with the same colors, cards and buttons.

// How long the route card is assumed to be until it has been measured.
const ROUTE_CARD_HEIGHT_GUESS = 300;
// How tall a ride card is assumed to be until it has been measured.
const PREVIEW_CARD_HEIGHT_GUESS = 260;
// A newly measured card this much taller or shorter re-checks the marker.
const CARD_HEIGHT_TOLERANCE = 24;
// Width and height of each round map control.
const CONTROL_SIZE = 40;
// The most of the map a card may cover, so some map always shows above it.
const CARD_MAX_SHARE = 0.6;

export default function MapScreen({
  drivers,
  isBoardLoading,
  isRefreshing,
  boardError,
  handleRefresh,
  onOpenRide,
  onGoHome,
}) {
  // The browser demo has no native map (read per render, so tests can
  // switch platforms).
  const isWeb = Platform.OS === 'web';
  // The key of the selected spot, or null.
  const [selectedSpotKey, setSelectedSpotKey] = useState(null);
  // With Reduce Motion the map jumps to its new view instead of gliding.
  const reduceMotion = useReduceMotion();
  const zoomMs = reduceMotion ? 0 : 250;
  const recenterMs = reduceMotion ? 0 : 400;
  // The id of the ride whose route is showing, or null while browsing.
  const [routeRideId, setRouteRideId] = useState(null);
  // Goes up by one each time Try Again is tapped, to look the route up again.
  const [routeAttempt, setRouteAttempt] = useState(0);
  // The answer to the latest route lookup: { key, status: 'road', coordinates,
  // distanceMeters, durationSeconds } or { key, status: 'unavailable' }. `key`
  // says which lookup it answers, so an old answer is never shown for a
  // different ride.
  const [routeResult, setRouteResult] = useState(null);
  // The map area's size, once laid out ({ width, height }; 0 until then).
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 });
  const mapRef = useRef(null);
  const routeCardHeightRef = useRef(ROUTE_CARD_HEIGHT_GUESS);
  const previewCardHeightRef = useRef(PREVIEW_CARD_HEIGHT_GUESS);
  // The card height the last reveal was worked out with.
  const revealedForHeightRef = useRef(null);
  // How much of the top of the map the status notes and the key cover.
  const topInsetRef = useRef(0);
  // The map's latest visible region, so the zoom buttons start from wherever
  // the user has pinched or panned to. Updated when the map reports a
  // finished move, and right away when a control asks for a new region
  // (so quick repeated taps build on each other).
  const regionRef = useRef(SMU_MAP_REGION);

  const spots = groupRidesBySpot(drivers);
  const offMapCount = countOffMapRides(drivers);
  // null again if the selected spot's last ride was cancelled.
  const selectedSpot = spots.find((spot) => spot.key === selectedSpotKey) || null;
  const isFirstLoad = isBoardLoading && drivers.length === 0;

  // The ride whose route is showing. null again if it was cancelled, or
  // edited so that it no longer has both points.
  const routeRide = drivers.find((ride) => ride.id === routeRideId && hasRoute(ride)) || null;
  const fromLat = routeRide ? routeRide.pickup.latitude : null;
  const fromLng = routeRide ? routeRide.pickup.longitude : null;
  const toLat = routeRide ? routeRide.destinationPoint.latitude : null;
  const toLng = routeRide ? routeRide.destinationPoint.longitude : null;
  const routeKey = routeRide ? `${fromLat},${fromLng}|${toLat},${toLng}|${routeAttempt}` : null;
  // 'loading' until the lookup for exactly this route has answered.
  const route =
    routeResult !== null && routeResult.key === routeKey ? routeResult : { status: 'loading' };

  // Zooms the map so every coordinate is visible above the route card.
  function fitMapTo(coordinates) {
    if (!mapRef.current) return;
    mapRef.current.fitToCoordinates(coordinates, {
      edgePadding: {
        top: 70,
        right: 50,
        bottom: routeCardHeightRef.current + spacing.md + 40,
        left: 50,
      },
      animated: !reduceMotion,
    });
  }

  // Looks up the driving route whenever a route view opens (or Try Again is
  // tapped). Leaving the route view, or opening another, abandons it.
  useEffect(() => {
    if (routeKey === null) return undefined;
    const from = { latitude: fromLat, longitude: fromLng };
    const to = { latitude: toLat, longitude: toLng };
    const controller = new AbortController();
    let isCurrent = true;

    fitMapTo([from, to]);
    fetchDrivingRoute(from, to, controller.signal)
      .then((found) => {
        if (!isCurrent) return;
        setRouteResult({ key: routeKey, status: 'road', ...found });
        fitMapTo(found.coordinates);
      })
      .catch((error) => {
        if (!isCurrent) return;
        console.warn('CarpoolBoard: route lookup failed', error);
        setRouteResult({ key: routeKey, status: 'unavailable' });
      });

    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [routeKey, fromLat, fromLng, toLat, toLng]);

  function handleViewRoute(rideId) {
    // Start from "loading" even if this ride's route was looked up before.
    setRouteResult(null);
    setRouteAttempt(0);
    setRouteRideId(rideId);
  }

  // The map's methods, or null if the map isn't ready (no ref yet).
  function readyMap() {
    const map = mapRef.current;
    return map && typeof map.animateToRegion === 'function' ? map : null;
  }

  // Pans (never zooms) so the spot's marker shows above the ride card. Does
  // nothing when it is already visible or the map hasn't been measured.
  function revealSpot(spot, cardHeight) {
    revealedForHeightRef.current = cardHeight;
    const map = readyMap();
    if (!map || !spot) return;
    const next = regionRevealingMarker({
      region: regionRef.current,
      coordinate: spot.coordinate,
      mapWidth: mapSize.width,
      mapHeight: mapSize.height,
      cardHeight: cardHeight + spacing.md,
      markerHeight: RIDE_MARKER_HEIGHT,
      topInset: topInsetRef.current,
      sideInset: CONTROL_SIZE,
    });
    if (!next) return;
    regionRef.current = next;
    map.animateToRegion(next, recenterMs);
  }

  function handleSelectSpot(spot) {
    setSelectedSpotKey(spot.key);
    revealSpot(spot, previewCardHeightRef.current);
  }

  // Zoom in / Zoom out: same center, smaller or larger visible area, kept
  // within the limits in lib/mapZoom.js. Only the map moves: the selected
  // marker, the ride card and the route view are left as they are.
  function handleZoom(factor) {
    const map = readyMap();
    if (!map) return;
    const next = zoomRegion(regionRef.current, factor);
    regionRef.current = next;
    map.animateToRegion(next, zoomMs);
  }

  // Re-center: while a route is open, frame that route again (the road
  // route once loaded, otherwise its two pins); while browsing, go back to
  // the campus view.
  function handleRecenter() {
    const map = readyMap();
    if (!map) return;
    if (routeRide) {
      fitMapTo(
        route.status === 'road'
          ? route.coordinates
          : [routeRide.pickup, routeRide.destinationPoint]
      );
      return;
    }
    regionRef.current = SMU_MAP_REGION;
    map.animateToRegion(SMU_MAP_REGION, recenterMs);
  }

  // Back to browsing: the spot the route was opened from is still selected.
  function handleCloseRoute() {
    setRouteRideId(null);
    if (mapRef.current) {
      regionRef.current = SMU_MAP_REGION;
      mapRef.current.animateToRegion(SMU_MAP_REGION, recenterMs);
    }
  }

  const showKey = !routeRide && !isFirstLoad && spots.length > 0;
  const showEmpty = !routeRide && !isFirstLoad && spots.length === 0;
  // Keeps every card short enough to leave some map showing above it.
  const cardMaxHeight = mapSize.height > 0 ? mapSize.height * CARD_MAX_SHARE : undefined;

  // Status note and map key. Over the top left of the map, stopping short
  // of the controls on the right; above the list on web.
  const statusOverlay = (
    <View
      style={[styles.topOverlay, isWeb && styles.topOverlayWeb]}
      pointerEvents="box-none"
      onLayout={(event) => {
        const { y, height } = event.nativeEvent.layout;
        topInsetRef.current = height > 0 ? y + height + spacing.sm : 0;
      }}
    >
      {routeRide ? null : isFirstLoad ? (
        <View style={styles.pill}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={styles.pillText}>Loading rides…</Text>
        </View>
      ) : spots.length > 0 && offMapCount > 0 ? (
        <View style={styles.pill}>
          <Ionicons name="information-circle" size={16} color={colors.textMuted} />
          <Text style={styles.pillText}>
            {offMapCount} more ride{offMapCount === 1 ? '' : 's'} without a pickup spot on Home
          </Text>
        </View>
      ) : null}

      {showKey && <MapKey />}
    </View>
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Map"
        subtitle={
          routeRide
            ? 'Showing one ride’s route'
            : isWeb
              ? 'Pickup spots with posted rides'
              : 'Tap a marker to see rides leaving from there'
        }
        right={
          <AppButton
            title="Refresh"
            icon="refresh"
            variant="secondary"
            size="sm"
            loading={isRefreshing}
            onPress={handleRefresh}
          />
        }
      />

      {boardError !== '' && (
        <View style={styles.padded}>
          <Notice message={boardError} tone="danger" />
        </View>
      )}

      <View
        style={styles.mapWrap}
        testID="map-area"
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setMapSize((current) =>
            current.width === width && current.height === height ? current : { width, height }
          );
        }}
      >
        {isWeb && statusOverlay}
        {isWeb ? (
          <WebSpotList
            spots={spots}
            selectedSpotKey={routeRide ? null : selectedSpotKey}
            onSelect={handleSelectSpot}
            hidden={routeRide !== null || isFirstLoad || spots.length === 0}
          />
        ) : (
          <MapView
            ref={mapRef}
            style={StyleSheet.absoluteFill}
            initialRegion={SMU_MAP_REGION}
            userInterfaceStyle={getColorScheme()}
            showsUserLocation={false}
            toolbarEnabled={false}
            // The screen decides when to pan (only when the card would
            // hide the marker), instead of Android re-centering every tap.
            moveOnMarkerPress={false}
            // Stops route framing (and pinching) from zooming in closer than
            // the Zoom in button can. No minimum is set, so the user can still
            // pinch out as far as they like and use Re-center to come back.
            maxZoomLevel={MAP_MAX_ZOOM_LEVEL}
            onRegionChangeComplete={(region) => {
              regionRef.current = region;
            }}
            onPress={(event) => {
              // Tapping the map itself (not a marker) closes the card.
              // The route view is only closed with its own Close buttons.
              if (event.nativeEvent.action !== 'marker-press' && !routeRide) {
                setSelectedSpotKey(null);
              }
            }}
          >
            {/* Route view: only this ride's two pins and the line between
                them. The other markers come back when it closes. */}
            {routeRide && (
              <Marker
                key="route-pickup"
                coordinate={routeRide.pickup}
                pinColor={colors.rider}
                title={routeRide.pickup.label}
                description="Pickup"
                accessibilityLabel={`Pickup: ${routeRide.pickup.label}`}
              />
            )}
            {routeRide && (
              <Marker
                key="route-destination"
                coordinate={routeRide.destinationPoint}
                pinColor={colors.success}
                title={routeRide.destinationPoint.label}
                description="Destination"
                accessibilityLabel={`Destination: ${routeRide.destinationPoint.label}`}
              />
            )}
            {routeRide && route.status === 'road' && (
              <Polyline
                coordinates={route.coordinates}
                strokeColor={colors.primary}
                strokeWidth={5}
                lineCap="round"
                lineJoin="round"
              />
            )}
            {/* Straight-line fallback: thin, pale and dashed so it can't be
                mistaken for the solid blue road route. */}
            {routeRide && route.status === 'unavailable' && (
              <Polyline
                coordinates={[routeRide.pickup, routeRide.destinationPoint]}
                strokeColor={colors.text}
                strokeWidth={3}
                lineDashPattern={[10, 10]}
              />
            )}

            {!routeRide &&
              spots.map((spot) => {
                const state = getSpotMarkerState(spot, selectedSpotKey);
                return (
                  <RideSpotMarker
                    // The look is part of the key so the marker's frozen
                    // image is redrawn when its state, count or palette
                    // changes.
                    key={`${spot.key}-${state}-${spot.rides.length}-${markerColorFor(state)}-${colors.markerOutline}`}
                    spot={spot}
                    state={state}
                    onPress={() => handleSelectSpot(spot)}
                  />
                );
              })}
          </MapView>
        )}

        {!isWeb && statusOverlay}

        {/* Map controls, top right, in both browsing and route view: zoom
            in/out as one group, Re-center on its own below. */}
        {!isWeb && (
          <View style={styles.controls}>
            <View style={styles.controlGroup}>
              <MapControlButton
                icon="add"
                label="Zoom in"
                onPress={() => handleZoom(ZOOM_IN_FACTOR)}
              />
              <View style={styles.controlDivider} />
              <MapControlButton
                icon="remove"
                label="Zoom out"
                onPress={() => handleZoom(ZOOM_OUT_FACTOR)}
              />
            </View>
            <View style={[styles.controlGroup, styles.controlGroupGap]}>
              <MapControlButton icon="locate" label="Re-center map" onPress={handleRecenter} />
            </View>
          </View>
        )}

        {/* Nothing to show: no ride on the board has a pickup spot. */}
        {showEmpty && (
          <View style={styles.emptyWrap} pointerEvents="box-none">
            <View style={styles.emptyCard}>
              <View style={styles.emptyIcon}>
                <Ionicons name="map-outline" size={24} color={colors.primary} />
              </View>
              <Text style={styles.emptyTitle}>No rides on the map yet</Text>
              <Text style={styles.emptyText}>
                {offMapCount > 0
                  ? `${offMapCount} ride${offMapCount === 1 ? ' has' : 's have'} no pickup spot. Drivers can add one by editing their ride.`
                  : 'Rides appear here once a driver posts one with a pickup spot.'}
              </Text>
              <AppButton
                title="Browse Rides"
                icon="list-outline"
                variant="secondary"
                size="sm"
                onPress={onGoHome}
                style={styles.emptyButton}
              />
            </View>
          </View>
        )}

        {/* Card for the selected spot */}
        {selectedSpot && !routeRide && (
          <View
            style={[styles.card, cardMaxHeight !== undefined && { maxHeight: cardMaxHeight }]}
            onLayout={(event) => {
              const height = event.nativeEvent.layout.height;
              previewCardHeightRef.current = height;
              // Re-check once the real height is known, if it differs much
              // from the height the marker was revealed for.
              const used = revealedForHeightRef.current;
              if (used === null || Math.abs(height - used) > CARD_HEIGHT_TOLERANCE) {
                revealSpot(selectedSpot, height);
              }
            }}
          >
            <View style={styles.cardHeader}>
              <View
                style={[
                  styles.cardDot,
                  { backgroundColor: markerColorFor(selectedSpot.isFull ? 'full' : 'available') },
                ]}
              />
              <View style={styles.cardTitleCol}>
                <Text style={styles.cardTitle} numberOfLines={2}>
                  {selectedSpot.label}
                </Text>
                <Text style={styles.cardSub}>
                  {selectedSpot.rides.length} ride{selectedSpot.rides.length === 1 ? '' : 's'} leaving
                  from here
                </Text>
              </View>
              <CloseButton label="Close ride preview" onPress={() => setSelectedSpotKey(null)} />
            </View>

            <ScrollView style={styles.cardList}>
              {selectedSpot.rides.map((ride) => (
                <View key={ride.id} style={styles.cardRide}>
                  <View style={styles.cardRideTop}>
                    <Avatar name={ride.name} role="driver" uri={ride.avatarUrl} size={40} />
                    <View style={styles.cardRideText}>
                      <Text style={styles.cardDestination} numberOfLines={2}>
                        To {ride.destination}
                      </Text>
                      <Text style={styles.cardMeta} numberOfLines={1}>
                        {ride.departureTime}
                      </Text>
                      <Text style={styles.cardMeta} numberOfLines={1}>
                        Driver: {ride.name}
                      </Text>
                      {/* Nearby spots that share a marker: say which one. */}
                      {selectedSpot.labels.length > 1 && (
                        <Text style={styles.cardMeta} numberOfLines={1}>
                          From {ride.pickup.label}
                        </Text>
                      )}
                    </View>
                    <Badge
                      label={
                        ride.seats === 0
                          ? 'Full'
                          : `${ride.seats} seat${ride.seats === 1 ? '' : 's'} left`
                      }
                      tone={ride.seats === 0 ? 'muted' : 'driver'}
                    />
                  </View>
                  <View style={styles.cardActions}>
                    <AppButton
                      title="Open Ride Details"
                      icon="arrow-forward"
                      size="sm"
                      onPress={() => onOpenRide(ride.id)}
                      style={styles.cardAction}
                    />
                    {hasRoute(ride) && (
                      <AppButton
                        title="View Route"
                        icon="navigate-outline"
                        variant="secondary"
                        size="sm"
                        onPress={() => handleViewRoute(ride.id)}
                        style={styles.cardAction}
                      />
                    )}
                  </View>
                  {!hasRoute(ride) && (
                    <Text style={styles.noRouteText}>
                      {ride.destinationPoint
                        ? 'This ride’s pickup spot and destination are the same place, so there is no route to show.'
                        : 'No route to show: this ride’s destination has no map location yet. The driver can add one by editing the ride.'}
                    </Text>
                  )}
                </View>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Route card for the ride whose route is showing */}
        {routeRide && (
          <View
            style={[styles.card, cardMaxHeight !== undefined && { maxHeight: cardMaxHeight }]}
            onLayout={(event) => {
              routeCardHeightRef.current = event.nativeEvent.layout.height;
            }}
          >
            <View style={styles.cardHeader}>
              <Ionicons name="navigate" size={18} color={colors.primary} />
              <View style={styles.cardTitleCol}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  Route
                </Text>
                <Text style={styles.cardSub} numberOfLines={1}>
                  {routeRide.name}’s ride · {routeRide.departureTime}
                </Text>
              </View>
              <CloseButton label="Close route" onPress={handleCloseRoute} />
            </View>

            <ScrollView style={styles.cardList}>
              <View style={styles.routeStops}>
                <RouteLine
                  pickup={routeRide.pickup.label}
                  destination={routeRide.destinationPoint.label}
                  compact
                />
                {/* The pin marks the preset place; what the driver typed may
                    be worded differently, so both are shown when they differ. */}
                {!isSameText(routeRide.destination, routeRide.destinationPoint.label) && (
                  <Text style={styles.routeTyped} numberOfLines={2}>
                    Driver’s description: {routeRide.destination}
                  </Text>
                )}
              </View>

              {route.status === 'loading' && (
                <View style={styles.routeLoading}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={styles.routeLoadingText}>Finding the driving route…</Text>
                </View>
              )}

              {route.status === 'road' && (
                <View>
                  <View style={styles.routeFacts}>
                    <Ionicons name="car-sport" size={18} color={colors.primary} />
                    <Text style={styles.routeFactsText}>
                      {formatMiles(route.distanceMeters)} · about{' '}
                      {formatDriveTime(route.durationSeconds)} drive
                    </Text>
                  </View>
                  <Text style={styles.routeCredit}>
                    Drive time is an estimate and doesn’t include live traffic. Route data ©
                    OpenStreetMap contributors, routed by OSRM.
                  </Text>
                </View>
              )}

              {route.status === 'unavailable' && (
                <View>
                  <Notice
                    tone="warning"
                    message={
                      isWeb
                        ? `Driving route unavailable right now. The two spots are ${formatMiles(
                            straightLineMeters(routeRide.pickup, routeRide.destinationPoint)
                          )} apart in a straight line, which is not a driving distance.`
                        : `Driving route unavailable right now. The dashed line is a straight line between the two pins (${formatMiles(
                            straightLineMeters(routeRide.pickup, routeRide.destinationPoint)
                          )}), not driving directions.`
                    }
                    style={styles.routeNotice}
                  />
                  <AppButton
                    title="Try Again"
                    icon="refresh"
                    variant="secondary"
                    size="sm"
                    onPress={() => setRouteAttempt((attempt) => attempt + 1)}
                  />
                </View>
              )}
            </ScrollView>

            <View style={styles.cardActions}>
              <AppButton
                title="Ride Details"
                icon="arrow-forward"
                size="sm"
                onPress={() => onOpenRide(routeRide.id)}
                style={styles.cardAction}
              />
              <AppButton
                title="Close Route"
                icon="close"
                variant="secondary"
                size="sm"
                onPress={handleCloseRoute}
                style={styles.cardAction}
              />
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

// The compact map key: what each marker color means. One screen-reader
// element, since the dots alone mean nothing when read out.
function MapKey() {
  return (
    <View
      style={styles.keyCard}
      accessible
      accessibilityLabel="Map key: blue markers have seats available. Gray markers are full. Teal is the selected pickup spot."
    >
      <KeyItem color={markerColorFor('available')} label="Seats open" />
      <KeyItem color={markerColorFor('full')} label="Full" />
      <KeyItem color={markerColorFor('selected')} label="Selected" />
    </View>
  );
}

function KeyItem({ color, label }) {
  return (
    <View style={styles.keyItem}>
      <View style={[styles.keyDot, { backgroundColor: color }]} />
      <Text style={styles.keyText}>{label}</Text>
    </View>
  );
}

function MapControlButton({ icon, label, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [styles.controlButton, pressed && styles.controlButtonPressed]}
    >
      <Ionicons name={icon} size={20} color={colors.text} />
    </Pressable>
  );
}

function CloseButton({ label, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={10}
      style={({ pressed }) => [styles.closeButton, pressed && styles.controlButtonPressed]}
    >
      <Ionicons name="close" size={20} color={colors.textMuted} />
    </Pressable>
  );
}

// Web only: the spots as a list, since there is no map to draw them on.
// Same order, colors and screen-reader labels as the markers.
function WebSpotList({ spots, selectedSpotKey, onSelect, hidden }) {
  if (hidden) return null;
  return (
    <ScrollView contentContainerStyle={styles.webList}>
      <Notice
        tone="info"
        message="The interactive map is in the Android and iOS app. In the browser, pickup spots with posted rides are listed here."
        style={styles.webNotice}
      />
      {spots.map((spot) => {
        const state = getSpotMarkerState(spot, selectedSpotKey);
        const count = spot.rides.length;
        return (
          <Pressable
            key={spot.key}
            onPress={() => onSelect(spot)}
            accessibilityRole="button"
            accessibilityLabel={spotAccessibilityLabel(spot)}
            accessibilityState={{ selected: state === 'selected' }}
            style={({ pressed }) => [
              styles.webRow,
              state === 'selected' && styles.webRowSelected,
              pressed && styles.controlButtonPressed,
            ]}
          >
            <View style={[styles.keyDot, styles.webDot, { backgroundColor: markerColorFor(state) }]} />
            <View style={styles.webRowText}>
              <Text style={styles.webRowTitle}>{spot.label}</Text>
              <Text style={styles.cardMeta}>
                {count} ride{count === 1 ? '' : 's'}
                {spot.isFull ? ' · Full' : ''}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// Whether a ride has both ends of a route: a pickup spot and a mapped
// destination that aren't the same place.
function hasRoute(ride) {
  return (
    ride.pickup !== null &&
    ride.destinationPoint !== null &&
    !isSamePickup(ride.pickup, ride.destinationPoint)
  );
}

function isSameText(a, b) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

const styles = createThemedStyles(() => ({
  screen: {
    flex: 1,
  },
  padded: {
    paddingHorizontal: gutter,
    paddingBottom: spacing.sm,
  },
  mapWrap: {
    flex: 1,
    overflow: 'hidden',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  topOverlay: {
    position: 'absolute',
    top: spacing.md,
    left: spacing.md,
    // Leaves room for the controls on the right.
    right: spacing.md + CONTROL_SIZE + spacing.md,
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  // No controls on the web list, and the note sits above the list instead.
  topOverlayWeb: {
    position: 'relative',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  controls: {
    position: 'absolute',
    top: spacing.md,
    right: spacing.md,
  },
  controlGroup: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    overflow: 'hidden',
    ...shadow.card,
  },
  controlGroupGap: {
    marginTop: spacing.sm,
  },
  controlDivider: {
    height: 1,
    backgroundColor: colors.border,
  },
  controlButton: {
    width: CONTROL_SIZE,
    height: CONTROL_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  controlButtonPressed: {
    opacity: 0.7,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: spacing.sm - 2,
    paddingHorizontal: spacing.md,
    ...shadow.card,
  },
  pillText: {
    ...typography.caption,
    color: colors.text,
    marginLeft: spacing.sm,
    flexShrink: 1,
  },
  keyCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    maxWidth: '100%',
    columnGap: spacing.md,
    rowGap: spacing.xs,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: spacing.sm - 2,
    paddingHorizontal: spacing.md,
    ...shadow.card,
  },
  keyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  keyDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: colors.markerOutline,
  },
  keyText: {
    ...typography.caption,
    color: colors.text,
  },
  emptyWrap: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    paddingHorizontal: gutter,
  },
  emptyCard: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.xl,
    ...shadow.card,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  emptyTitle: {
    ...typography.title,
    color: colors.text,
    textAlign: 'center',
  },
  emptyText: {
    ...typography.body,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 21,
    marginTop: spacing.xs,
  },
  emptyButton: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.xl,
  },
  card: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    ...shadow.card,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  cardDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  cardTitleCol: {
    flex: 1,
    marginHorizontal: spacing.sm,
  },
  cardTitle: {
    ...typography.title,
    color: colors.text,
  },
  cardSub: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: 2,
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
  },
  // Shrinks (and scrolls) when the card reaches its height limit.
  cardList: {
    flexGrow: 0,
    flexShrink: 1,
  },
  cardRide: {
    paddingTop: spacing.md,
  },
  cardRideTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardRideText: {
    flex: 1,
    marginLeft: spacing.md,
    marginRight: spacing.sm,
  },
  cardDestination: {
    ...typography.bodyStrong,
    color: colors.text,
  },
  cardMeta: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: 2,
  },
  // Side by side, wrapping onto two lines when the text is large.
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  cardAction: {
    flexGrow: 1,
    flexBasis: 140,
  },
  noRouteText: {
    ...typography.caption,
    color: colors.textMuted,
    lineHeight: 17,
    marginTop: spacing.sm,
  },
  routeStops: {
    paddingTop: spacing.md,
  },
  routeTyped: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: spacing.sm,
  },
  routeLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md,
  },
  routeLoadingText: {
    ...typography.label,
    color: colors.textMuted,
    marginLeft: spacing.sm,
  },
  routeFacts: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md,
  },
  routeFactsText: {
    ...typography.bodyStrong,
    color: colors.text,
    marginLeft: spacing.sm,
    flex: 1,
  },
  routeCredit: {
    ...typography.caption,
    color: colors.textMuted,
    lineHeight: 17,
    marginTop: spacing.xs,
  },
  routeNotice: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  webList: {
    padding: spacing.md,
    paddingBottom: spacing.xxxl * 4,
  },
  webNotice: {
    marginBottom: spacing.md,
  },
  webRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  webRowSelected: {
    borderColor: colors.rider,
    backgroundColor: colors.riderSoft,
  },
  webDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  webRowText: {
    flex: 1,
    marginHorizontal: spacing.md,
  },
  webRowTitle: {
    ...typography.bodyStrong,
    color: colors.text,
  },
}));
