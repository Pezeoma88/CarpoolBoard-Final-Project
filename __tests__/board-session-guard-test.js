// Automated tests for the board's session guard (final submission).
//
// The problem: Expo Go logged `permission denied for table ride_requests`
// (Postgres 42501). Board tables are granted to the `authenticated` role
// only, so that error means a query went out with no user session and ran
// as `anon`. It happened when a board load was still running as the session
// ended (a password reset's recovery session signing out, Log Out during a
// refresh, a failed token refresh on returning to the app).
//
// Real code under test: lib/boardLoader.js.
// Faked: lib/supabase (a fake query builder that records every table query
// and a fake auth session that tests can end at any point), and the review
// loader. No network is used.

import { fetchBoardData, getSessionUserId, isPermissionError } from '../lib/boardLoader';
import { supabase } from '../lib/supabase';
import { loadReviewData } from '../lib/reviews';

jest.mock('../lib/supabase', () => ({
  supabase: { from: jest.fn(), auth: { getSession: jest.fn() } },
}));
jest.mock('../lib/reviews', () => ({ loadReviewData: jest.fn() }));

const ME = 'user-1';

// The session on the fake device: a user id, or null when signed out.
let sessionUserId = ME;
// Every table queried, in order.
let queriedTables = [];
// Runs after the query for a table answers (e.g. to sign out mid-load).
let afterQuery = {};
// Errors to answer with, per table.
let failures = {};

const ROWS = {
  rides: [{ id: 'ride-1', driver_id: 'driver-1' }],
  ride_requests: [{ id: 'req-1', ride_id: 'ride-1', rider_id: ME, status: 'pending' }],
  profiles: [{ id: 'driver-1', name: 'Dana' }, { id: ME, name: 'Me' }],
};

// A thenable query builder: every filter returns itself, awaiting it runs
// the "query" against the current session, like supabase-js would.
function fakeQuery(table) {
  const builder = {
    select: () => builder,
    order: () => builder,
    in: () => builder,
    eq: () => builder,
    then(resolve, reject) {
      queriedTables.push({ table, asUser: sessionUserId });
      let result;
      if (failures[table]) {
        result = { data: null, error: failures[table] };
      } else if (sessionUserId === null) {
        // What Postgres says to `anon` for a table it has no grant on.
        result = { data: null, error: { code: '42501', message: `permission denied for table ${table}` } };
      } else {
        result = { data: ROWS[table], error: null };
      }
      afterQuery[table]?.();
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return builder;
}

beforeEach(() => {
  jest.resetAllMocks();
  sessionUserId = ME;
  queriedTables = [];
  afterQuery = {};
  failures = {};
  supabase.from.mockImplementation(fakeQuery);
  supabase.auth.getSession.mockImplementation(async () => ({
    data: { session: sessionUserId ? { user: { id: sessionUserId } } : null },
    error: null,
  }));
  loadReviewData.mockResolvedValue({ reviewRows: [], ratingSummaries: {} });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  console.warn.mockRestore();
});

describe('Board loads only with a live session', () => {
  test('SG-01: signed in: loads rides, requests, profiles and my requests', async () => {
    const result = await fetchBoardData({ myProfileId: ME, isCurrent: () => true });
    expect(result.kind).toBe('ok');
    expect(result.rideRows).toEqual(ROWS.rides);
    expect(result.myRequestRows).toEqual(ROWS.ride_requests);
    expect(Object.keys(result.profileMap).sort()).toEqual(['driver-1', ME]);
    expect(queriedTables.map((q) => q.table)).toEqual(['rides', 'ride_requests', 'profiles', 'ride_requests']);
    expect(queriedTables.every((q) => q.asUser === ME)).toBe(true);
  });

  test('SG-02: no session (not restored yet, or signed out): no table is queried at all', async () => {
    sessionUserId = null;
    const result = await fetchBoardData({ myProfileId: ME, isCurrent: () => true });
    expect(result).toEqual({ kind: 'stale' });
    expect(queriedTables).toEqual([]);
    expect(loadReviewData).not.toHaveBeenCalled();
  });

  test('SG-03: signed out right after rides load: ride_requests is never queried as anon', async () => {
    afterQuery.rides = () => {
      sessionUserId = null;
    };
    const result = await fetchBoardData({ myProfileId: ME, isCurrent: () => true });
    expect(result).toEqual({ kind: 'stale' });
    expect(queriedTables.map((q) => q.table)).toEqual(['rides']);
    expect(queriedTables.some((q) => q.asUser === null)).toBe(false);
  });

  test('SG-04: the app moved on (sign-out, password reset) mid-load: stops before the next query', async () => {
    let current = true;
    afterQuery.ride_requests = () => {
      current = false;
    };
    const result = await fetchBoardData({ myProfileId: ME, isCurrent: () => current });
    expect(result).toEqual({ kind: 'stale' });
    expect(queriedTables.map((q) => q.table)).toEqual(['rides', 'ride_requests']);
    expect(loadReviewData).not.toHaveBeenCalled();
  });

  test('SG-05: a session for someone else is not used for this person’s load', async () => {
    sessionUserId = 'someone-else';
    const result = await fetchBoardData({ myProfileId: ME, isCurrent: () => true });
    expect(result).toEqual({ kind: 'stale' });
    expect(queriedTables).toEqual([]);
  });

  test('SG-06: a query that fails after the session ended is stale, not a load error', async () => {
    // The session ends while the ride_requests query is in flight.
    failures.ride_requests = { code: '42501', message: 'permission denied for table ride_requests' };
    afterQuery.ride_requests = () => {
      sessionUserId = null;
    };
    await expect(fetchBoardData({ myProfileId: ME, isCurrent: () => true })).resolves.toEqual({
      kind: 'stale',
    });
  });

  test('SG-07: a real failure while still signed in is still reported', async () => {
    failures.rides = { code: '08006', message: 'connection failure' };
    await expect(fetchBoardData({ myProfileId: ME, isCurrent: () => true })).rejects.toEqual(failures.rides);
  });

  test('SG-08: no profile id means nothing to load', async () => {
    await expect(fetchBoardData({ myProfileId: null, isCurrent: () => true })).resolves.toEqual({
      kind: 'stale',
    });
    expect(supabase.auth.getSession).not.toHaveBeenCalled();
    expect(queriedTables).toEqual([]);
  });

  test('SG-09: reviews failing does not fail the board', async () => {
    loadReviewData.mockRejectedValue(new Error('reviews down'));
    const result = await fetchBoardData({ myProfileId: ME, isCurrent: () => true });
    expect(result.kind).toBe('ok');
    expect(result.reviewData).toBeNull();
  });
});

describe('Helpers', () => {
  test('SG-10: getSessionUserId is null for no session, an auth error, or a thrown error', async () => {
    expect(await getSessionUserId()).toBe(ME);
    sessionUserId = null;
    expect(await getSessionUserId()).toBeNull();
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('refresh failed') });
    expect(await getSessionUserId()).toBeNull();
    supabase.auth.getSession.mockRejectedValueOnce(new Error('storage unavailable'));
    expect(await getSessionUserId()).toBeNull();
  });

  test('SG-11: isPermissionError recognizes 42501 and PostgREST JWT errors only', () => {
    expect(isPermissionError({ code: '42501' })).toBe(true);
    expect(isPermissionError({ code: 'PGRST301' })).toBe(true);
    expect(isPermissionError({ code: '08006' })).toBe(false);
    expect(isPermissionError(null)).toBe(false);
  });
});
