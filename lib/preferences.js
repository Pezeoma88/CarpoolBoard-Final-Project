import * as SecureStore from 'expo-secure-store';
import {
  DEFAULT_ACCESSIBILITY_SETTINGS,
  parseAccessibilitySettings,
  serializeAccessibilitySettings,
} from './accessibilitySettings';

// Small on-device preferences, kept in expo-secure-store next to the
// session (lib/secureSessionStorage.js). None of this is a credential:
//   carpoolboard.appearance        'light' or 'dark' (the Light/Dark setting)
//   carpoolboard.intro.<user id>   'pending' while a new account hasn't
//                                  finished the app intro, 'done' after
//   carpoolboard.accessibility     JSON of the Profile › Accessibility
//                                  settings (lib/accessibilitySettings.js)
//   carpoolboard.passwordReset     'pending' from just before a reset code
//                                  is checked until the reset's session is
//                                  signed out (see lib/auth.js)
// Nothing here is sent to Supabase. Every read/write is best effort: if
// storage fails the app just falls back to Light, to not showing the intro
// again, and to Accessibility Mode off, rather than blocking sign-in.

const OPTIONS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const APPEARANCE_KEY = 'carpoolboard.appearance';
const ACCESSIBILITY_KEY = 'carpoolboard.accessibility';
const PASSWORD_RESET_KEY = 'carpoolboard.passwordReset';

// SecureStore keys may only contain letters, digits, ".", "-" and "_".
function introKey(userId) {
  return `carpoolboard.intro.${String(userId).replace(/[^A-Za-z0-9._-]/g, '_')}`;
}

// Read synchronously at launch so the first screen already uses the saved
// scheme (no flash of Light before Dark).
export function loadSavedColorScheme() {
  try {
    return SecureStore.getItem(APPEARANCE_KEY, OPTIONS) === 'dark' ? 'dark' : 'light';
  } catch (error) {
    console.warn('CarpoolBoard: reading the appearance setting failed', error);
    return 'light';
  }
}

export async function saveColorScheme(scheme) {
  try {
    await SecureStore.setItemAsync(APPEARANCE_KEY, scheme === 'dark' ? 'dark' : 'light', OPTIONS);
  } catch (error) {
    console.warn('CarpoolBoard: saving the appearance setting failed', error);
  }
}

// Read synchronously at launch, like the appearance, so the first screen is
// already drawn at the saved text size. Always a complete settings object.
export function loadAccessibilitySettings() {
  try {
    return parseAccessibilitySettings(SecureStore.getItem(ACCESSIBILITY_KEY, OPTIONS));
  } catch (error) {
    console.warn('CarpoolBoard: reading the accessibility settings failed', error);
    return { ...DEFAULT_ACCESSIBILITY_SETTINGS };
  }
}

export async function saveAccessibilitySettings(settings) {
  try {
    await SecureStore.setItemAsync(ACCESSIBILITY_KEY, serializeAccessibilitySettings(settings), OPTIONS);
  } catch (error) {
    console.warn('CarpoolBoard: saving the accessibility settings failed', error);
  }
}

// 'pending', 'done', or null when this account has no intro status on this
// phone.
export async function getIntroStatus(userId) {
  try {
    const value = await SecureStore.getItemAsync(introKey(userId), OPTIONS);
    return value === 'pending' || value === 'done' ? value : null;
  } catch (error) {
    console.warn('CarpoolBoard: reading the intro status failed', error);
    return null;
  }
}

export async function setIntroStatus(userId, status) {
  try {
    await SecureStore.setItemAsync(introKey(userId), status, OPTIONS);
  } catch (error) {
    console.warn('CarpoolBoard: saving the intro status failed', error);
  }
}

// Password reset in progress. A reset code signs the person in with a
// recovery session that is only meant for choosing a new password, and is
// signed out as soon as that's done or cancelled. Supabase stores it like
// any other session, so if the app is closed partway, the next launch would
// restore it as an ordinary sign-in. This flag lets the app tell the two
// apart (lib/auth.js endUnfinishedPasswordReset).
export async function markPasswordResetPending() {
  try {
    await SecureStore.setItemAsync(PASSWORD_RESET_KEY, 'pending', OPTIONS);
  } catch (error) {
    console.warn('CarpoolBoard: saving the password reset state failed', error);
  }
}

export async function clearPasswordResetPending() {
  try {
    await SecureStore.deleteItemAsync(PASSWORD_RESET_KEY, OPTIONS);
  } catch (error) {
    console.warn('CarpoolBoard: clearing the password reset state failed', error);
  }
}

// false when there's no flag or it can't be read.
export async function isPasswordResetPending() {
  try {
    return (await SecureStore.getItemAsync(PASSWORD_RESET_KEY, OPTIONS)) === 'pending';
  } catch (error) {
    console.warn('CarpoolBoard: reading the password reset state failed', error);
    return false;
  }
}
