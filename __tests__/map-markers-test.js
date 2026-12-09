// Automated tests for the Map tab's ride markers (final submission).
//
// Replaces the Prototype 10 suggested-spot tests: the orange/amber diamond
// markers for preset landmarks are gone from the map. Only posted rides with
// a valid pickup are drawn: blue while a seat is open, gray when full, teal
// for the selected spot. The landmarks are still offered in the ride form.
//
// Real code under test: screens/MapScreen.js, components/RideSpotMarker.js,
// lib/mapMarkers.js, screens/RideForm.js (pickup choices only).
// Faked: react-native-maps (a native map can't run in Jest; the fake records
// each marker's props by accessibility label and each animateToRegion call),
// fetchDrivingRoute from lib/routing.js (so no network is used),
// expo-location (imported by the ride form) and the icon font.
//
// Expected values (names, coordinates, colors, wording) are written out here
// rather than imported from the app, so the app's own constants cannot
// define what counts as correct.

import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import MapScreen from '../screens/MapScreen';
import RideForm from '../screens/RideForm';
import { fetchDrivingRoute } from '../lib/routing';
import {
  countOffMapRides,
  groupRidesBySpot,
  regionRevealingMarker,
} from '../lib/mapMarkers';
import { AccessibilityContext } from '../lib/useAccessibility';
import { DEFAULT_ACCESSIBILITY_SETTINGS } from '../lib/accessibilitySettings';

// --- Fakes -----------------------------------------------------------------

const mockMap = { animateToRegion: jest.fn(), fitToCoordinates: jest.fn() };
// Each marker's props from the most recent render, by accessibility label.
let mockMarkers = {};
let mockMapProps = null;

jest.mock('react-native-maps', () => {
  const React = require('react');
  const { Pressable, View } = require('react-native');

  function MapView({ ref, children, ...props }) {
    mockMarkers = {};
    mockMapProps = props;
    React.useImperativeHandle(ref, () => mockMap);
    return (
      <View testID="fake-map">
        {/* Stands in for a tap on the map itself, away from any marker. */}
        <Pressable
          testID="fake-map-background"
          onPress={() => props.onPress?.({ nativeEvent: { action: 'press' } })}
        />
        {children}
      </View>
    );
  }

  function Marker({ children, onPress, accessibilityLabel, ...props }) {
    mockMarkers[accessibilityLabel] = { ...props, hasCustomView: children != null };
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={() => onPress?.({ nativeEvent: { action: 'marker-press' } })}
      >
        {children}
      </Pressable>
    );
  }

  return { __esModule: true, default: MapView, Marker, Polyline: () => null };
});

jest.mock('../lib/routing', () => ({
  ...jest.requireActual('../lib/routing'),
  fetchDrivingRoute: jest.fn(),
}));

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  hasServicesEnabledAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

jest.mock('@react-native-vector-icons/ionicons', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }) => <Text testID={`icon-${name}`} />,
  };
});

// --- Test data -------------------------------------------------------------

// The 9 preset SMU landmarks, written out.
const LANDMARKS = [
  'Hughes-Trigg Student Center',
  'Fondren Library',
  'Dallas Hall',
  'Moody Coliseum',
  'Gerald J. Ford Stadium',
  'Dedman Center for Lifetime Sports',
  'Meadows Museum',
  'George W. Bush Presidential Center',
  'SMU/Mockingbird Station',
];

const FONDREN = { latitude: 32.84454, longitude: -96.78343, label: 'Fondren Library' };
const HUGHES_TRIGG = { latitude: 32.84354, longitude: -96.7833, label: 'Hughes-Trigg Student Center' };
const MOODY = { latitude: 32.8404, longitude: -96.78068, label: 'Moody Coliseum' };
// About 11 m from Fondren Library's saved point: close enough to overlap.
const NEAR_FONDREN = { latitude: 32.84464, longitude: -96.78343, label: 'Fondren Library east steps' };

// SMU_MAP_REGION, written out.
const SMU = { latitude: 32.8413, longitude: -96.7805, latitudeDelta: 0.018, longitudeDelta: 0.018 };

function makeRide(id, pickup, { seats = 2, destinationPoint = null } = {}) {
  return {
    id,
    name: `Driver ${id}`,
    avatarUrl: null,
    destination: destinationPoint ? destinationPoint.label : 'Downtown Dallas',
    departureTime: 'Today, 5:00 PM',
    seats,
    pickup,
    destinationPoint,
  };
}

// --- Helpers ---------------------------------------------------------------

function mapProps(overrides = {}) {
  return {
    drivers: [],
    isBoardLoading: false,
    isRefreshing: false,
    boardError: '',
    handleRefresh: jest.fn(),
    onOpenRide: jest.fn(),
    onGoHome: jest.fn(),
    ...overrides,
  };
}

async function renderMap(drivers = [], overrides = {}) {
  const props = mapProps({ drivers, ...overrides });
  const view = await render(<MapScreen {...props} />);
  return { ...props, view };
}

const press = (name) => fireEvent.press(screen.getByRole('button', { name }));
const flat = (node) => StyleSheet.flatten(node.props.style) || {};

// Gives the map area (and optionally the ride card) a size, as a phone would.
async function layOut({ width = 400, height = 600 } = {}) {
  await fireEvent(screen.getByTestId('map-area'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width, height } },
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  mockMarkers = {};
  mockMapProps = null;
});

// --- Tests -----------------------------------------------------------------

describe('Map markers come only from posted rides', () => {
  test('MK-01: with no rides, nothing is drawn: no suggested spots, no diamonds, no orange', async () => {
    const { onGoHome } = await renderMap([]);

    expect(Object.keys(mockMarkers)).toHaveLength(0);
    expect(screen.queryAllByTestId('suggested-diamond')).toHaveLength(0);
    expect(screen.queryByText(/suggested/i)).toBeNull();
    expect(screen.queryByText(/diamond/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Suggested spots list/ })).toBeNull();

    // Empty state, with a Browse Rides button that goes to Home.
    expect(screen.getByText('No rides on the map yet')).toBeOnTheScreen();
    expect(screen.getByText('Rides appear here once a driver posts one with a pickup spot.')).toBeOnTheScreen();
    await press('Browse Rides');
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });

  test('MK-02: each ride with a valid pickup gets a marker at its coordinates; others are skipped', async () => {
    const broken = makeRide('broken', { latitude: Number.NaN, longitude: -96.78, label: 'Nowhere' });
    const none = makeRide('none', null);
    await renderMap([makeRide('f', FONDREN), makeRide('m', MOODY), broken, none]);

    expect(Object.keys(mockMarkers).sort()).toEqual(['Fondren Library: 1 ride', 'Moody Coliseum: 1 ride']);
    expect(mockMarkers['Fondren Library: 1 ride'].coordinate).toEqual({ latitude: 32.84454, longitude: -96.78343 });
    expect(mockMarkers['Moody Coliseum: 1 ride'].coordinate).toEqual({ latitude: 32.8404, longitude: -96.78068 });
    // The marker's point is the tip at its bottom middle.
    expect(mockMarkers['Fondren Library: 1 ride'].anchor).toEqual({ x: 0.5, y: 1 });
    expect(screen.getByText('2 more rides without a pickup spot on Home')).toBeOnTheScreen();
  });

  test('MK-03: landmarks without a ride are not drawn, even when other rides are posted', async () => {
    await renderMap([makeRide('f', FONDREN)]);
    for (const name of LANDMARKS.filter((label) => label !== 'Fondren Library')) {
      expect(Object.keys(mockMarkers).some((label) => label.startsWith(name))).toBe(false);
    }
  });

  test('MK-04: rides with pickups but every one off the map still show the empty state with its count', async () => {
    await renderMap([makeRide('none', null)]);
    expect(
      screen.getByText('1 ride has no pickup spot. Drivers can add one by editing their ride.')
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Browse Rides' })).toBeOnTheScreen();
  });

  test('MK-05: during the first load only the loading note shows', async () => {
    await renderMap([], { isBoardLoading: true });
    expect(screen.getByText('Loading rides…')).toBeOnTheScreen();
    expect(screen.queryByText('No rides on the map yet')).toBeNull();
    expect(screen.queryByLabelText(/^Map key/)).toBeNull();
  });
});

describe('Marker colors, stacking and decluttering', () => {
  test('MK-06: blue for open seats, gray for full, teal for the selected spot', async () => {
    await renderMap([makeRide('f', FONDREN, { seats: 2 }), makeRide('m', MOODY, { seats: 0 })]);

    const badge = (state) => flat(screen.getByTestId(`ride-marker-${state}`).children[0]);
    expect(badge('available').backgroundColor).toBe('#2563EB');
    expect(badge('full').backgroundColor).toBe('#6B7280');
    expect(screen.queryByTestId('ride-marker-selected')).toBeNull();

    await press('Fondren Library: 1 ride');
    expect(badge('selected').backgroundColor).toBe('#0D9488');
    expect(screen.queryByTestId('ride-marker-available')).toBeNull();
    // Still gray: only the tapped spot changes.
    expect(badge('full').backgroundColor).toBe('#6B7280');
  });

  test('MK-07: the selected marker is stacked above every other marker; open above full', async () => {
    await renderMap([makeRide('f', FONDREN), makeRide('m', MOODY, { seats: 0 }), makeRide('h', HUGHES_TRIGG)]);
    const open = mockMarkers['Fondren Library: 1 ride'].zIndex;
    const full = mockMarkers['Moody Coliseum: 1 ride, full'].zIndex;
    expect(open).toBeGreaterThan(full);

    await press('Hughes-Trigg Student Center: 1 ride');
    const selected = mockMarkers['Hughes-Trigg Student Center: 1 ride'].zIndex;
    expect(selected).toBeGreaterThan(mockMarkers['Fondren Library: 1 ride'].zIndex);
    expect(selected).toBeGreaterThan(mockMarkers['Moody Coliseum: 1 ride, full'].zIndex);
  });

  test('MK-08: rides at one spot share one marker showing the count', async () => {
    await renderMap([makeRide('a', FONDREN), makeRide('b', FONDREN), makeRide('c', FONDREN, { seats: 0 })]);
    expect(Object.keys(mockMarkers)).toEqual(['Fondren Library: 3 rides']);
    expect(screen.getByText('3')).toBeOnTheScreen();
  });

  test('MK-09: overlapping nearby pickups share a marker; the card says where each ride leaves from', async () => {
    await renderMap([makeRide('a', FONDREN), makeRide('b', NEAR_FONDREN), makeRide('h', HUGHES_TRIGG)]);
    // Hughes-Trigg is ~110 m away: its own marker.
    expect(Object.keys(mockMarkers).sort()).toEqual([
      'Fondren Library: 2 rides',
      'Hughes-Trigg Student Center: 1 ride',
    ]);

    await press('Fondren Library: 2 rides');
    expect(screen.getByText('2 rides leaving from here')).toBeOnTheScreen();
    expect(screen.getByText('From Fondren Library')).toBeOnTheScreen();
    expect(screen.getByText('From Fondren Library east steps')).toBeOnTheScreen();
  });

  test('MK-10: markers stop redrawing their custom view shortly after they are drawn', async () => {
    jest.useFakeTimers();
    try {
      await renderMap([makeRide('f', FONDREN)]);
      expect(mockMarkers['Fondren Library: 1 ride'].tracksViewChanges).toBe(true);
      await act(async () => {
        jest.advanceTimersByTime(600);
      });
      expect(mockMarkers['Fondren Library: 1 ride'].tracksViewChanges).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  test('MK-11: Android does not re-center on every marker tap (the screen decides)', async () => {
    await renderMap([makeRide('f', FONDREN)]);
    expect(mockMapProps.moveOnMarkerPress).toBe(false);
  });
});

describe('Map key, card and route view', () => {
  test('MK-12: a compact key explains the three colors as one screen-reader element', async () => {
    await renderMap([makeRide('f', FONDREN)]);
    expect(screen.getByText('Seats open')).toBeOnTheScreen();
    expect(screen.getByText('Full')).toBeOnTheScreen();
    expect(screen.getByText('Selected')).toBeOnTheScreen();
    expect(
      screen.getByLabelText(
        'Map key: blue markers have seats available. Gray markers are full. Teal is the selected pickup spot.'
      )
    ).toBeOnTheScreen();
  });

  test('MK-13: tapping a marker opens its card; Close and a tap on the map close it', async () => {
    const { onOpenRide } = await renderMap([makeRide('f', FONDREN)]);
    await press('Fondren Library: 1 ride');
    expect(screen.getByText('1 ride leaving from here')).toBeOnTheScreen();
    await press('Open Ride Details');
    expect(onOpenRide).toHaveBeenCalledWith('f');

    await press('Close ride preview');
    expect(screen.queryByText('1 ride leaving from here')).toBeNull();

    await press('Fondren Library: 1 ride');
    await fireEvent.press(screen.getByTestId('fake-map-background'));
    expect(screen.queryByText('1 ride leaving from here')).toBeNull();
  });

  test('MK-14: a marker the card would cover is panned above the card, at the same zoom', async () => {
    // Moody Coliseum sits ~55% of the way down the campus view: 330 px of
    // 600, just under the top of a 260 px card.
    await renderMap([makeRide('m', MOODY)]);
    await layOut({ width: 400, height: 600 });
    await press('Moody Coliseum: 1 ride');

    expect(mockMap.animateToRegion).toHaveBeenCalledTimes(1);
    const next = mockMap.animateToRegion.mock.calls[0][0];
    expect(next.latitudeDelta).toBe(SMU.latitudeDelta);
    expect(next.longitudeDelta).toBe(SMU.longitudeDelta);
    // The map moved south (the marker moved up the screen) and not sideways.
    expect(next.latitude).toBeLessThan(SMU.latitude);
    expect(next.longitude).toBe(SMU.longitude);
    // Where the marker ends up: above the card (260 + 12 px tall).
    const tipY = ((next.latitude + next.latitudeDelta / 2 - MOODY.latitude) / next.latitudeDelta) * 600;
    expect(tipY).toBeLessThanOrEqual(600 - 272);
  });

  test('MK-15: a marker already clear of the card does not move the map', async () => {
    // Dallas Hall-ish: near the top of the campus view.
    const north = { latitude: 32.8466, longitude: -96.7849, label: 'North spot' };
    await renderMap([makeRide('n', north)]);
    await layOut({ width: 400, height: 600 });
    await press('North spot: 1 ride');
    expect(mockMap.animateToRegion).not.toHaveBeenCalled();
  });

  test('MK-16: with Reduce Motion the pan is a jump, not a glide', async () => {
    const accessibility = {
      settings: DEFAULT_ACCESSIBILITY_SETTINGS,
      systemReduceMotion: true,
      reduceMotion: true,
      simplifiedInterface: false,
      updateSettings: jest.fn(),
    };
    await render(
      <AccessibilityContext.Provider value={accessibility}>
        <MapScreen {...mapProps({ drivers: [makeRide('m', MOODY)] })} />
      </AccessibilityContext.Provider>
    );
    await layOut();
    await press('Moody Coliseum: 1 ride');
    expect(mockMap.animateToRegion).toHaveBeenCalledTimes(1);
    expect(mockMap.animateToRegion.mock.calls[0][1]).toBe(0);
  });

  test('MK-17: route view keeps its pickup and destination pins, and hides the ride markers and key', async () => {
    fetchDrivingRoute.mockReturnValue(new Promise(() => {}));
    await renderMap([makeRide('r', HUGHES_TRIGG, { destinationPoint: FONDREN }), makeRide('m', MOODY)]);
    await press('Hughes-Trigg Student Center: 1 ride');
    await press('View Route');

    expect(Object.keys(mockMarkers).sort()).toEqual([
      'Destination: Fondren Library',
      'Pickup: Hughes-Trigg Student Center',
    ]);
    // These stay the native pins they always were.
    expect(mockMarkers['Pickup: Hughes-Trigg Student Center'].pinColor).toBe('#0D9488');
    expect(mockMarkers['Destination: Fondren Library'].pinColor).toBe('#16A34A');
    expect(screen.queryByLabelText(/^Map key/)).toBeNull();

    await press('Close Route');
    expect(mockMarkers['Moody Coliseum: 1 ride']).toBeDefined();
    expect(screen.getByLabelText(/^Map key/)).toBeOnTheScreen();
  });

  test('MK-18: nothing on the map changes the rides passed in', async () => {
    const drivers = [makeRide('a', FONDREN), makeRide('b', NEAR_FONDREN), makeRide('n', null)];
    const before = JSON.parse(JSON.stringify(drivers));
    await renderMap(drivers);
    await layOut();
    await press('Fondren Library: 2 rides');
    await press('Zoom in');
    await press('Re-center map');
    expect(drivers).toEqual(before);
  });
});

describe('lib/mapMarkers.js', () => {
  test('MK-19: groupRidesBySpot keeps ride order, counts, labels and fullness', () => {
    const spots = groupRidesBySpot([
      makeRide('a', FONDREN, { seats: 0 }),
      makeRide('b', MOODY, { seats: 0 }),
      makeRide('c', FONDREN, { seats: 1 }),
      makeRide('d', null),
    ]);
    expect(spots.map((s) => [s.label, s.rides.map((r) => r.id), s.isFull])).toEqual([
      ['Fondren Library', ['a', 'c'], false],
      ['Moody Coliseum', ['b'], true],
    ]);
    expect(countOffMapRides([makeRide('a', FONDREN), makeRide('d', null)])).toBe(1);
  });

  test('MK-20: regionRevealingMarker leaves the map alone before it has a size', () => {
    expect(
      regionRevealingMarker({ region: SMU, coordinate: MOODY, mapWidth: 0, mapHeight: 0, cardHeight: 200 })
    ).toBeNull();
  });

  test('MK-21: regionRevealingMarker centers a marker that is off the side of the map', () => {
    const east = { latitude: SMU.latitude, longitude: SMU.longitude + 0.0089 };
    const next = regionRevealingMarker({
      region: SMU,
      coordinate: east,
      mapWidth: 400,
      mapHeight: 600,
      cardHeight: 100,
      sideInset: 40,
    });
    expect(next.longitude).toBe(east.longitude);
    expect(next.latitudeDelta).toBe(SMU.latitudeDelta);
  });
});

describe('Pickup suggestions stay in the ride form', () => {
  function FormHarness() {
    const [pickupInput, setPickupInput] = useState(null);
    return (
      <RideForm
        currentUser={{ name: 'Test Driver' }}
        editingRideId={null}
        editingDriver={null}
        destinationInput=""
        setDestinationInput={jest.fn()}
        pickupInput={pickupInput}
        setPickupInput={setPickupInput}
        destinationPointInput={null}
        setDestinationPointInput={jest.fn()}
        departureAtInput={null}
        departurePickerMode={null}
        setDeparturePickerMode={jest.fn()}
        departurePickerMinimumDate={new Date(0)}
        handleToggleDeparturePicker={jest.fn()}
        handleDeparturePicked={jest.fn()}
        seatsInput="1"
        setSeatsInput={jest.fn()}
        formError=""
        isSubmittingDriver={false}
        handleSaveDriver={jest.fn()}
        resetForm={jest.fn()}
        rideConfirmation={null}
        handleEditPostedRide={jest.fn()}
        handleFinishPostedRide={jest.fn()}
      />
    );
  }

  test('MK-22: all 9 campus landmarks are still offered as pickup choices, and one can be chosen', async () => {
    await render(<FormHarness />);
    for (const name of LANDMARKS) {
      expect(screen.getByRole('radio', { name })).toBeOnTheScreen();
    }
    await fireEvent.press(screen.getByRole('radio', { name: 'Meadows Museum' }));
    expect(screen.getByRole('radio', { name: 'Meadows Museum', selected: true })).toBeOnTheScreen();
  });
});

describe('Web demo (no native map in the browser)', () => {
  const { Platform } = require('react-native');

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('MK-23: on web the spots are listed with the same labels and the card still opens', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    const { onOpenRide } = await renderMap([makeRide('f', FONDREN), makeRide('m', MOODY, { seats: 0 })]);

    // No native map, markers or map controls.
    expect(screen.queryByTestId('fake-map')).toBeNull();
    expect(Object.keys(mockMarkers)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
    expect(screen.getByText(/The interactive map is in the Android and iOS app/)).toBeOnTheScreen();

    await press('Fondren Library: 1 ride');
    expect(screen.getByText('1 ride leaving from here')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Fondren Library: 1 ride' })).toBeSelected();
    await press('Open Ride Details');
    expect(onOpenRide).toHaveBeenCalledWith('f');
    expect(screen.getByRole('button', { name: 'Moody Coliseum: 1 ride, full' })).toBeOnTheScreen();
  });

  test('MK-24: on web with no rides, the empty state and Browse Rides still show', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    const { onGoHome } = await renderMap([]);
    expect(screen.getByText('No rides on the map yet')).toBeOnTheScreen();
    await press('Browse Rides');
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });
});
