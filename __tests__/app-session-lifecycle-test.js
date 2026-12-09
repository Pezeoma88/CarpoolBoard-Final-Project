// App-level tests for the Supabase session lifecycle (final submission).
//
// Renders the real App and drives it through launch, ride loading, Log Out,
// a password reset, and a reset abandoned by closing the app, against a
// fake Supabase that behaves like the real grants: every board table is
// readable only with a signed-in session, and a query sent without one is
// answered with Postgres 42501, as `anon` gets in production.
//
// Pins down:
//   AP-01  a restored session signs in, loads the profile and the board
//   AP-02  Log Out returns to sign-in, with no query ever sent as anon
//   AP-03  a password reset never loads the board with its recovery
//          session, and ends signed out with the reset flag cleared
//   AP-04  a recovery session left by closing the app mid-reset is signed
//          out at the next launch instead of opening the app (regression)
//   AP-05  a normal restored session is not affected by that check
//   AP-06  a stale reset flag with no session is forgotten at launch
//
// Faked: lib/supabase, expo-secure-store (in memory), react-native-maps,
// expo-location and the icon font. No network is used.

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { supabase } from '../lib/supabase';

// --- Fake device storage ----------------------------------------------------

const mockStore = new Map();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItem: jest.fn((key) => (mockStore.has(key) ? mockStore.get(key) : null)),
  getItemAsync: jest.fn(async (key) => (mockStore.has(key) ? mockStore.get(key) : null)),
  setItemAsync: jest.fn(async (key, value) => {
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key) => {
    mockStore.delete(key);
  }),
}));

const RESET_FLAG = 'carpoolboard.passwordReset';

// --- Fake Supabase ------------------------------------------------------------

const ME = { id: 'user-1', email: 'jordan@example.edu' };
const mockAuth = {
  // The session on this device: { user } or null.
  session: null,
  listeners: [],
  emit(event) {
    for (const listener of this.listeners) listener(event, this.session);
  },
};
// Every table query, with the user it ran as ('anon' without a session).
let mockQueries = [];

jest.mock('../lib/supabase', () => {
  const tables = () => ({
    profiles: [
      { id: 'user-1', username: 'jordan', name: 'Jordan Rider', role: 'rider', bio: null, vehicle_make_model: null, avatar_path: null },
      { id: 'driver-1', username: 'dana', name: 'Dana Driver', role: 'driver', bio: null, vehicle_make_model: null, avatar_path: null },
    ],
    rides: [
      {
        id: 'ride-1',
        driver_id: 'driver-1',
        destination: 'Dallas Love Field',
        departure_at: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
        seat_count: 3,
        created_at: '2026-12-01T00:00:00Z',
        pickup_lat: 32.84454,
        pickup_lng: -96.78343,
        pickup_label: 'Fondren Library',
        destination_lat: null,
        destination_lng: null,
        destination_label: null,
      },
    ],
    ride_requests: [],
    driver_reviews: [],
    driver_rating_summary: [],
  });

  function query(table) {
    const filters = [];
    let single = false;
    const builder = {};
    for (const name of ['select', 'order', 'in', 'or', 'limit', 'abortSignal', 'retry', 'update']) {
      builder[name] = () => builder;
    }
    builder.eq = (column, value) => {
      filters.push([column, value]);
      return builder;
    };
    builder.maybeSingle = () => {
      single = true;
      return builder;
    };
    builder.then = (resolve, reject) => {
      // Read when the query runs, not when the mock is set up.
      const asUser = mockAuth.session ? mockAuth.session.user.id : 'anon';
      mockQueries.push({ table, asUser });
      let result;
      if (asUser === 'anon') {
        result = { data: null, error: { code: '42501', message: `permission denied for table ${table}` } };
      } else {
        let rows = tables()[table] || [];
        for (const [column, value] of filters) rows = rows.filter((row) => row[column] === value);
        result = { data: single ? rows[0] || null : rows, error: null };
      }
      return Promise.resolve(result).then(resolve, reject);
    };
    return builder;
  }

  return {
    supabase: {
      from: jest.fn(query),
      rpc: jest.fn(async () => ({ data: null, error: null })),
      functions: { invoke: jest.fn() },
      storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: '' } }) }) },
      auth: {
        onAuthStateChange: jest.fn(),
        getSession: jest.fn(),
        signOut: jest.fn(),
        verifyOtp: jest.fn(),
        updateUser: jest.fn(),
        resetPasswordForEmail: jest.fn(),
        startAutoRefresh: jest.fn(),
        stopAutoRefresh: jest.fn(),
      },
    },
  };
});

// The library's own Jest mock, which lays out like a phone screen.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

jest.mock('react-native-maps', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View, Marker: View, Polyline: () => null };
});

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  hasServicesEnabledAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

jest.mock('@react-native-vector-icons/ionicons', () => {
  const { Text } = require('react-native');
  return { __esModule: true, default: ({ name }) => <Text testID={`icon-${name}`} /> };
});

// --- Helpers ----------------------------------------------------------------

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });

// App is required here, not imported at the top: it reads the device
// storage while loading, and the in-memory store must exist first.
async function launch() {
  const App = require('../App').default;
  await render(<App />);
  await settle();
}

const press = async (name) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};

const anonQueries = () => mockQueries.filter((q) => q.asUser === 'anon');
const boardQueries = () => mockQueries.filter((q) => ['rides', 'ride_requests'].includes(q.table));

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  mockQueries = [];
  mockAuth.session = null;
  mockAuth.listeners = [];

  jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: () => {} }));
  jest.spyOn(console, 'warn').mockImplementation(() => {});

  // Like supabase-js: a new listener hears INITIAL_SESSION with whatever
  // session is stored on the device.
  supabase.auth.onAuthStateChange.mockImplementation((listener) => {
    mockAuth.listeners.push(listener);
    setTimeout(() => listener('INITIAL_SESSION', mockAuth.session), 0);
    return {
      data: {
        subscription: {
          unsubscribe: () => {
            mockAuth.listeners = mockAuth.listeners.filter((l) => l !== listener);
          },
        },
      },
    };
  });
  supabase.auth.getSession.mockImplementation(async () => ({ data: { session: mockAuth.session }, error: null }));
  supabase.auth.signOut.mockImplementation(async () => {
    mockAuth.session = null;
    mockAuth.emit('SIGNED_OUT');
    return { error: null };
  });
  supabase.auth.verifyOtp.mockImplementation(async () => {
    // A recovery code signs the person in, like a normal session.
    mockAuth.session = { user: ME };
    mockAuth.emit('SIGNED_IN');
    return { error: null };
  });
  supabase.auth.updateUser.mockResolvedValue({ error: null });
  supabase.auth.resetPasswordForEmail.mockResolvedValue({ error: null });
});

afterEach(() => {
  console.warn.mockRestore();
});

// --- Tests ------------------------------------------------------------------

describe('Session lifecycle in the App', () => {
  test('AP-01: a restored session signs in and loads the rides, all as the signed-in user', async () => {
    mockAuth.session = { user: ME };
    await launch();

    expect(screen.getByText(/Dallas Love Field/)).toBeOnTheScreen();
    expect(boardQueries().map((q) => q.table)).toEqual(['rides', 'ride_requests', 'ride_requests']);
    expect(anonQueries()).toEqual([]);
  });

  test('AP-02: Log Out returns to sign-in, and no query is ever sent without a session', async () => {
    mockAuth.session = { user: ME };
    await launch();
    await fireEvent.press(screen.getByRole('tab', { name: 'Profile' }));
    await settle();
    const before = mockQueries.length;
    await press('Log Out');

    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(screen.getByText('Forgot password?')).toBeOnTheScreen();
    expect(mockQueries.slice(before)).toEqual([]);
    expect(anonQueries()).toEqual([]);
  });

  test('AP-03: a password reset never loads the board with its recovery session', async () => {
    await launch();
    await fireEvent.press(screen.getByText('Forgot password?'));
    await settle();
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. jordan@example.edu'), ME.email);
    await press('Email Me a Code');
    await fireEvent.changeText(screen.getByPlaceholderText('6-digit code'), '123456');
    await fireEvent.changeText(screen.getByPlaceholderText('At least 8 characters'), 'NewPassword1');
    await fireEvent.changeText(screen.getByPlaceholderText('Type it again'), 'NewPassword1');
    // Saving the password takes a while, as over a real network: the
    // recovery session is live (and the app has loaded its profile)
    // until it answers.
    let finishSaving;
    supabase.auth.updateUser.mockImplementation(
      () => new Promise((resolve) => {
        finishSaving = () => resolve({ error: null });
      })
    );
    await press('Save New Password');
    expect(mockAuth.session).toEqual({ user: ME });
    expect(mockStore.get(RESET_FLAG)).toBe('pending');
    expect(boardQueries()).toEqual([]);

    await act(async () => finishSaving());
    await settle();

    expect(supabase.auth.verifyOtp).toHaveBeenCalledTimes(1);
    expect(supabase.auth.updateUser).toHaveBeenCalledWith({ password: 'NewPassword1' });
    expect(screen.getByText('Password changed')).toBeOnTheScreen();
    // The recovery session ended, and with it the reset flag.
    expect(mockAuth.session).toBeNull();
    expect(mockStore.has(RESET_FLAG)).toBe(false);
    // The board was never loaded for the recovery session, and nothing
    // went out as anon (the old cause of the 42501 warning).
    expect(boardQueries()).toEqual([]);
    expect(anonQueries()).toEqual([]);
  });

  test('AP-04: a recovery session left by closing the app mid-reset is signed out at the next launch', async () => {
    // What a reset leaves behind when the app is closed after the code was
    // accepted but before the new password was saved.
    mockAuth.session = { user: ME };
    mockStore.set(RESET_FLAG, 'pending');
    await launch();

    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockAuth.session).toBeNull();
    expect(mockStore.has(RESET_FLAG)).toBe(false);
    expect(screen.getByText(/Your password reset wasn’t finished/)).toBeOnTheScreen();
    expect(screen.queryByText(/Dallas Love Field/)).toBeNull();
    // Not even the profile was read with the recovery session.
    expect(mockQueries).toEqual([]);
  });

  test('AP-05: a normal restored session (no reset flag) is not signed out', async () => {
    mockAuth.session = { user: ME };
    await launch();
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
    expect(screen.queryByText(/Your password reset wasn’t finished/)).toBeNull();
    expect(screen.getByText(/Dallas Love Field/)).toBeOnTheScreen();
  });

  test('AP-06: a stale reset flag with no session is forgotten at launch', async () => {
    mockStore.set(RESET_FLAG, 'pending');
    await launch();
    expect(mockStore.has(RESET_FLAG)).toBe(false);
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
    expect(screen.getByText('Forgot password?')).toBeOnTheScreen();
  });
});
