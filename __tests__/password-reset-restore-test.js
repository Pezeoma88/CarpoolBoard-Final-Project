// Regression tests: a password reset's recovery session must never be
// restored as a normal sign-in (final submission).
//
// A reset code signs the person in with a recovery session that is only
// for choosing a new password. Supabase stores it like any other session,
// so closing the app before the reset finished used to open the app,
// signed in, at the next launch (possibly without a new password ever
// being saved). The device now remembers a reset is under way from before
// the code is checked until the session is signed out.
//
// Real code under test: lib/auth.js and lib/preferences.js.
// Faked: lib/supabase and expo-secure-store (in memory). The App-level
// behaviour is covered in app-session-lifecycle-test.js (AP-03 to AP-06).

import * as SecureStore from 'expo-secure-store';
import { endUnfinishedPasswordReset, signOut, verifyRecoveryCode } from '../lib/auth';
import { supabase } from '../lib/supabase';

const mockStore = new Map();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItem: jest.fn(),
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock('../lib/supabase', () => ({
  supabase: { auth: { verifyOtp: jest.fn(), signOut: jest.fn() } },
}));

const FLAG = 'carpoolboard.passwordReset';
const CODE = { email: 'jordan@example.edu', code: '123456' };

beforeEach(() => {
  jest.resetAllMocks();
  mockStore.clear();
  SecureStore.getItemAsync.mockImplementation(async (key) => (mockStore.has(key) ? mockStore.get(key) : null));
  SecureStore.setItemAsync.mockImplementation(async (key, value) => {
    mockStore.set(key, value);
  });
  SecureStore.deleteItemAsync.mockImplementation(async (key) => {
    mockStore.delete(key);
  });
  supabase.auth.verifyOtp.mockResolvedValue({ error: null });
  supabase.auth.signOut.mockResolvedValue({ error: null });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  console.warn.mockRestore();
});

describe('Remembering a reset under way', () => {
  test('PR-01: the flag is saved BEFORE the code is sent, so closing the app mid-check is covered', async () => {
    supabase.auth.verifyOtp.mockImplementation(async () => {
      expect(mockStore.get(FLAG)).toBe('pending');
      return { error: null };
    });
    await expect(verifyRecoveryCode(CODE)).resolves.toEqual({ kind: 'verified' });
    expect(mockStore.get(FLAG)).toBe('pending');
  });

  test('PR-02: a rejected code clears the flag (no recovery session exists)', async () => {
    supabase.auth.verifyOtp.mockResolvedValue({
      error: { status: 403, code: 'otp_expired', message: 'Token has expired or is invalid' },
    });
    const result = await verifyRecoveryCode(CODE);
    expect(result.kind).toBe('error');
    expect(mockStore.has(FLAG)).toBe(false);
  });

  test('PR-03: signing out (reset finished or cancelled, or Log Out) clears the flag', async () => {
    mockStore.set(FLAG, 'pending');
    await signOut();
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockStore.has(FLAG)).toBe(false);
  });

  test('PR-04: the flag is cleared even when the sign-out reports an error (local session is gone anyway)', async () => {
    mockStore.set(FLAG, 'pending');
    supabase.auth.signOut.mockResolvedValue({ error: new Error('offline') });
    await signOut();
    expect(mockStore.has(FLAG)).toBe(false);
  });
});

describe('endUnfinishedPasswordReset at launch', () => {
  test('PR-05: a restored session with the flag set is signed out', async () => {
    mockStore.set(FLAG, 'pending');
    await expect(endUnfinishedPasswordReset({ isRestoredSession: true, isRecoveringNow: false })).resolves.toBe(true);
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockStore.has(FLAG)).toBe(false);
  });

  test('PR-06: a restored session without the flag is kept', async () => {
    await expect(endUnfinishedPasswordReset({ isRestoredSession: true, isRecoveringNow: false })).resolves.toBe(false);
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });

  test('PR-07: the reset happening right now is never interrupted', async () => {
    mockStore.set(FLAG, 'pending');
    await expect(endUnfinishedPasswordReset({ isRestoredSession: true, isRecoveringNow: true })).resolves.toBe(false);
    await expect(endUnfinishedPasswordReset({ isRestoredSession: false, isRecoveringNow: true })).resolves.toBe(false);
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
    expect(mockStore.get(FLAG)).toBe('pending');
  });

  test('PR-08: a sign-in typed this launch is never signed out by it', async () => {
    mockStore.set(FLAG, 'pending');
    await expect(endUnfinishedPasswordReset({ isRestoredSession: false, isRecoveringNow: false })).resolves.toBe(false);
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });

  test('PR-09: unreadable storage keeps the session rather than blocking sign-in', async () => {
    SecureStore.getItemAsync.mockRejectedValue(new Error('keychain locked'));
    await expect(endUnfinishedPasswordReset({ isRestoredSession: true, isRecoveringNow: false })).resolves.toBe(false);
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });

  test('PR-10: failing to save the flag does not stop the reset itself', async () => {
    SecureStore.setItemAsync.mockRejectedValue(new Error('keychain locked'));
    await expect(verifyRecoveryCode(CODE)).resolves.toEqual({ kind: 'verified' });
  });
});
