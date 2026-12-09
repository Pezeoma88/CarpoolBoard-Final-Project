import { supabase } from './supabase';
import { BOARD_PROFILE_COLUMNS } from './board';
import { loadReviewData } from './reviews';

// Loads the board from Supabase, but only while a signed-in session exists.
//
// Why: every board table (rides, ride_requests, profiles, reviews) is
// granted to the `authenticated` role only (supabase/auth-2-lockdown.sql).
// When supabase-js has no session it sends the publishable key instead of a
// user token, the request runs as `anon`, and Postgres answers 42501
// "permission denied for table ...". That happened when a load was still
// running as the session ended, e.g. a password reset (whose recovery
// session briefly loads the board) signing out, Log Out mid-refresh, or a
// return to the foreground whose token refresh failed. So before each
// protected query this checks that the session still exists and still
// belongs to the person the load started for, and stops quietly otherwise.
// Nothing here weakens or works around Row Level Security.

const REQUEST_COLUMNS = 'id, ride_id, rider_id, reason, status, created_at';

// Thrown (internally) when the load should stop without an error message.
class StaleLoad extends Error {}

// The Supabase Auth user id of the session on this device, or null when
// there is none (signed out, or a token refresh that failed). getSession
// also waits for a refresh that is due, so the next query has a fresh token.
export async function getSessionUserId() {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) return null;
    return data?.session?.user?.id ?? null;
  } catch (error) {
    return null;
  }
}

// Whether a Supabase error means "no permission as this role": 42501 from
// Postgres, or PostgREST's expired/invalid token codes.
export function isPermissionError(error) {
  if (!error) return false;
  return ['42501', 'PGRST301', 'PGRST302', 'PGRST303'].includes(String(error.code));
}

// Loads rides, their pending/accepted requests, reviews (optional), the
// profiles those rows point at, and the signed-in person's own requests.
//
// `myProfileId` is who the load is for; `isCurrent()` says whether the app
// still wants it (same person signed in, no password reset under way).
// Resolves to
//   { kind: 'ok', rideRows, requestRows, profileMap, myRequestRows, reviewData }
//   { kind: 'stale' }  nobody to load for any more: nothing was applied
// and throws the Supabase error when a query fails while still signed in.
export async function fetchBoardData({ myProfileId, isCurrent }) {
  async function ensureCurrent() {
    if (!myProfileId || !isCurrent()) throw new StaleLoad();
    const sessionUserId = await getSessionUserId();
    if (sessionUserId !== myProfileId || !isCurrent()) throw new StaleLoad();
  }

  // Runs one protected query, only with a live session. A failure after
  // the session has gone is treated as stale, not as a load error.
  async function run(makeQuery) {
    await ensureCurrent();
    const result = await makeQuery();
    if (result.error) {
      if (!isCurrent() || (await getSessionUserId()) !== myProfileId) throw new StaleLoad();
      throw result.error;
    }
    return result.data;
  }

  try {
    const rideRows = await run(() =>
      supabase
        .from('rides')
        .select(
          'id, driver_id, destination, departure_at, seat_count, created_at, pickup_lat, pickup_lng, pickup_label, destination_lat, destination_lng, destination_label'
        )
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
    );

    const requestRows = await run(() =>
      supabase
        .from('ride_requests')
        .select(REQUEST_COLUMNS)
        .in('status', ['pending', 'accepted'])
        .order('created_at', { ascending: true })
    );

    // Reviews are an add-on: if they can't be loaded, the board still
    // loads and screens show that reviews are unavailable.
    let reviewData = null;
    await ensureCurrent();
    try {
      reviewData = await loadReviewData({
        driverIds: rideRows.map((ride) => ride.driver_id),
        myProfileId,
      });
    } catch (error) {
      if (!isCurrent()) throw new StaleLoad();
      console.warn('CarpoolBoard: failed to load driver reviews', error);
    }

    const profileIds = [
      ...new Set([
        ...rideRows.map((ride) => ride.driver_id),
        ...requestRows.map((req) => req.rider_id),
        // Review authors, so reviews can show who wrote them.
        ...(reviewData ? reviewData.reviewRows.map((row) => row.rider_id) : []),
      ]),
    ];
    let profileMap = {};
    if (profileIds.length > 0) {
      // Only what the board shows (name + photo): other people's emails
      // aren't needed.
      const profileRows = await run(() =>
        supabase.from('profiles').select(BOARD_PROFILE_COLUMNS).in('id', profileIds)
      );
      profileMap = Object.fromEntries(profileRows.map((row) => [row.id, row]));
    }

    // The signed-in person's own requests, including denied/cancelled.
    const myRequestRows = await run(() =>
      supabase
        .from('ride_requests')
        .select(REQUEST_COLUMNS)
        .eq('rider_id', myProfileId)
        .order('created_at', { ascending: false })
    );

    // Last check: the person may have signed out while the final query ran.
    if (!isCurrent()) throw new StaleLoad();
    return { kind: 'ok', rideRows, requestRows, profileMap, myRequestRows, reviewData };
  } catch (error) {
    if (error instanceof StaleLoad) {
      return { kind: 'stale' };
    }
    throw error;
  }
}
