import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import {
  getBiometricsPreference,
  getLoginCapabilities,
  loginWithBiometrics,
  loginWithPin,
  MAX_BIOMETRIC_ATTEMPTS,
  saveBiometricsPreference,
} from '../services/authService';
import { useAuthStore } from '../stores/authStore';

interface Props {
  /** Called once the user has logged in, or signed out of the saved session. */
  onDone: () => void;
}

type Mode = 'loading' | 'biometric' | 'pin' | 'offer';

/**
 * Guards a wallet session restored from SecureStore. The PIN is the device
 * PIN, verified by the OS; the app never sees or stores it.
 */
export default function LoginScreen({ onDone }: Props) {
  const clearAuth = useAuthStore((state) => state.clearAuth);
  const [mode, setMode] = useState<Mode>('loading');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const failedAttempts = useRef(0);
  /** Offer biometrics after this PIN login: available, but never chosen. */
  const shouldOffer = useRef(false);

  const promptPin = useCallback(async () => {
    setMode('pin');
    setBusy(true);
    const success = await loginWithPin();
    setBusy(false);
    if (!success) {
      setMessage('PIN login was not completed. Please try again.');
      return;
    }
    if (shouldOffer.current) {
      setMessage(null);
      setMode('offer');
      return;
    }
    onDone();
  }, [onDone]);

  const promptBiometrics = useCallback(async () => {
    setMode('biometric');
    setMessage(null);
    setBusy(true);
    const result = await loginWithBiometrics();
    setBusy(false);

    if (result === 'success') {
      onDone();
      return;
    }
    if (result === 'cancelled') return;
    if (result === 'failed') {
      failedAttempts.current += 1;
      if (failedAttempts.current < MAX_BIOMETRIC_ATTEMPTS) {
        const left = MAX_BIOMETRIC_ATTEMPTS - failedAttempts.current;
        setMessage(`Not recognised. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`);
        return;
      }
      setMessage('Biometric login failed too many times. Use your device PIN.');
    }
    await promptPin();
  }, [onDone, promptPin]);

  useEffect(() => {
    let active = true;

    const start = async () => {
      let useBiometricLogin = false;
      try {
        const [capabilities, preference] = await Promise.all([
          getLoginCapabilities(),
          getBiometricsPreference(),
        ]);
        if (!active) return;
        if (!capabilities.deviceSecure) {
          // No screen lock to check against; blocking would lock the user out.
          onDone();
          return;
        }
        shouldOffer.current = capabilities.biometrics && preference === null;
        useBiometricLogin = capabilities.biometrics && preference === true;
      } catch {
        // Fail closed: ask for the PIN.
        if (!active) return;
      }
      await (useBiometricLogin ? promptBiometrics() : promptPin());
    };

    void start();
    return () => {
      active = false;
    };
  }, [onDone, promptBiometrics, promptPin]);

  const finishOffer = async (enabled: boolean) => {
    try {
      await saveBiometricsPreference(enabled);
    } catch {
      // Already logged in; an unsaved choice just means being asked again.
    }
    onDone();
  };

  const enableBiometrics = async () => {
    setBusy(true);
    const result = await loginWithBiometrics();
    setBusy(false);
    if (result === 'success') {
      await finishOffer(true);
    } else {
      setMessage('Biometrics could not be confirmed. Try again or skip for now.');
    }
  };

  const signOut = async () => {
    await clearAuth();
    onDone();
  };

  if (mode === 'loading') {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color="#2d6a2d" accessibilityLabel="Loading" />
      </View>
    );
  }

  const primary = {
    biometric: { label: 'Use biometrics', onPress: promptBiometrics },
    pin: { label: 'Use device PIN', onPress: promptPin },
    offer: { label: 'Enable biometrics', onPress: enableBiometrics },
  }[mode];

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{mode === 'offer' ? 'Log in faster next time' : 'Welcome back'}</Text>
      <Text style={styles.body}>
        {mode === 'offer'
          ? 'Use Face ID or your fingerprint instead of your PIN. You can change this in Security Settings.'
          : 'Log in to continue to Amana.'}
      </Text>

      {message ? (
        <Text style={styles.message} accessibilityRole="alert">
          {message}
        </Text>
      ) : null}

      <TouchableOpacity
        testID="login-primary"
        style={[styles.button, busy && styles.buttonDisabled]}
        onPress={() => void primary.onPress()}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy, busy }}
      >
        <Text style={styles.buttonText}>{primary.label}</Text>
      </TouchableOpacity>

      {mode === 'biometric' && (
        <TouchableOpacity
          testID="login-use-pin"
          style={styles.link}
          onPress={() => void promptPin()}
          disabled={busy}
          accessibilityRole="button"
        >
          <Text style={styles.linkText}>Use device PIN</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity
        testID={mode === 'offer' ? 'login-skip-biometrics' : 'login-sign-out'}
        style={styles.link}
        onPress={() => void (mode === 'offer' ? finishOffer(false) : signOut())}
        disabled={busy}
        accessibilityRole="button"
      >
        <Text style={styles.linkText}>{mode === 'offer' ? 'Not now' : 'Sign out'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f0f4f0',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1a3a1a',
    textAlign: 'center',
  },
  body: {
    fontSize: 14,
    color: '#555',
    textAlign: 'center',
    lineHeight: 22,
    marginTop: 8,
    marginBottom: 24,
  },
  message: {
    fontSize: 13,
    color: '#991b1b',
    textAlign: 'center',
    marginBottom: 16,
  },
  button: {
    backgroundColor: '#2d6a2d',
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  link: { paddingVertical: 12, alignItems: 'center' },
  linkText: { color: '#2d6a2d', fontSize: 14, fontWeight: '500' },
});
