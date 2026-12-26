import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

/** SecureStore keys may only contain alphanumerics, `.`, `-` and `_`. */
export const BIOMETRICS_PREFERENCE_KEY = 'amana_biometrics_enabled';
/** Where the preference lived before it moved to SecureStore. */
export const LEGACY_BIOMETRICS_PREFERENCE_KEY = 'amana:biometrics_enabled';

/** Failed biometric prompts allowed at login before the PIN is required. */
export const MAX_BIOMETRIC_ATTEMPTS = 3;

/**
 * - `failed`: the prompt was rejected and counts towards the attempt limit.
 * - `cancelled`: dismissed by the user or the system; not a failed attempt.
 * - `use_pin`: the user asked for the PIN, or the OS locked biometrics.
 */
export type BiometricLoginResult = 'success' | 'failed' | 'cancelled' | 'use_pin';

export interface LoginCapabilities {
  /** Biometric hardware is present and a credential is enrolled. */
  biometrics: boolean;
  /** The device has any screen lock (PIN, pattern, password or biometrics). */
  deviceSecure: boolean;
}

/** The stored preference, or null when the user has never chosen. */
export async function getBiometricsPreference(): Promise<boolean | null> {
  let stored = await SecureStore.getItemAsync(BIOMETRICS_PREFERENCE_KEY);
  if (stored === null) {
    stored = await AsyncStorage.getItem(LEGACY_BIOMETRICS_PREFERENCE_KEY);
    if (stored !== null) {
      await SecureStore.setItemAsync(BIOMETRICS_PREFERENCE_KEY, stored);
      await AsyncStorage.removeItem(LEGACY_BIOMETRICS_PREFERENCE_KEY);
    }
  }
  return stored === null ? null : stored !== 'false';
}

export async function saveBiometricsPreference(enabled: boolean): Promise<void> {
  await SecureStore.setItemAsync(BIOMETRICS_PREFERENCE_KEY, enabled ? 'true' : 'false');
}

export async function getLoginCapabilities(): Promise<LoginCapabilities> {
  const [hardware, enrolled, level] = await Promise.all([
    LocalAuthentication.hasHardwareAsync(),
    LocalAuthentication.isEnrolledAsync(),
    LocalAuthentication.getEnrolledLevelAsync(),
  ]);
  return {
    biometrics: hardware && enrolled,
    deviceSecure: level !== LocalAuthentication.SecurityLevel.NONE,
  };
}

/** Biometrics only: the OS may not substitute the device PIN. */
export async function loginWithBiometrics(): Promise<BiometricLoginResult> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Log in to Amana',
      cancelLabel: 'Cancel',
      disableDeviceFallback: true,
    });
    if (result.success) return 'success';
    switch (result.error) {
      case 'user_cancel':
      case 'app_cancel':
      case 'system_cancel':
        return 'cancelled';
      case 'user_fallback':
      case 'lockout':
        return 'use_pin';
      default:
        return 'failed';
    }
  } catch {
    return 'failed';
  }
}

/** Log in with the device PIN (or pattern/password), verified by the OS. */
export async function loginWithPin(): Promise<boolean> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Enter your device PIN to log in to Amana',
      fallbackLabel: 'Use device PIN',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    return result.success;
  } catch {
    return false;
  }
}
