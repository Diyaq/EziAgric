import { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainerRef } from '@react-navigation/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ActivityIndicator, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { useAuthStore } from './stores/authStore';
import {
  registerForPushNotifications,
  storePushTokenOnBackend,
  setupNotificationListeners,
  checkNotificationPermissions,
} from './services/notification.service';
import type { RootStackParamList } from './types/navigation';
import { AppNavigator } from './navigation/AppNavigator';
import type { NotificationData } from './services/notification.service';
import { CrashErrorBoundary } from './components/CrashErrorBoundary';
import OnboardingScreen, { ONBOARDING_SEEN_KEY } from './screens/OnboardingScreen';
import LoginScreen from './screens/LoginScreen';
import { useAttestationSync } from './hooks/useAttestationSync';

export default function App() {
  const { getToken, token } = useAuthStore();
  const [bootstrapped, setBootstrapped] = useState(false);
  const [onboardingSeen, setOnboardingSeen] = useState<boolean | null>(null);
  // A session restored from a previous launch needs a login before use; a fresh
  // wallet sign-in during this launch does not.
  const [locked, setLocked] = useState(false);
  const unlock = useCallback(() => setLocked(false), []);
  const navigationRef = useRef<NavigationContainerRef<RootStackParamList> | null>(null);

  // Upload queued driver attestations as soon as the device is online again.
  useAttestationSync(!!token);

  useEffect(() => {
    const bootstrap = async () => {
      const [restoredToken, seen] = await Promise.all([
        getToken(),
        SecureStore.getItemAsync(ONBOARDING_SEEN_KEY),
      ]);
      setLocked(!!restoredToken);
      setOnboardingSeen(seen === 'true');
      setBootstrapped(true);
    };
    bootstrap();
  }, [getToken]);

  useEffect(() => {
    if (!token) return;

    const setupNotifications = async () => {
      const hasPermission = await checkNotificationPermissions();
      if (!hasPermission) return;

      const pushToken = await registerForPushNotifications();
      if (pushToken) {
        await storePushTokenOnBackend(pushToken, token);
      }
    };

    setupNotifications();

    const unsubscribe = setupNotificationListeners((data: NotificationData) => {
      if (data.tradeId && navigationRef.current) {
        navigationRef.current.navigate('TradeDetail', { tradeId: data.tradeId });
      } else if (data.screen && navigationRef.current) {
        navigationRef.current.navigate(data.screen as any);
      }
    });

    return unsubscribe;
  }, [token]);

  if (!bootstrapped) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f0f4f0' }}>
        <ActivityIndicator size="large" color="#2d6a2d" />
      </View>
    );
  }

  if (!onboardingSeen) {
    return (
      <CrashErrorBoundary>
        <SafeAreaProvider>
          <OnboardingScreen onDone={() => setOnboardingSeen(true)} />
        </SafeAreaProvider>
      </CrashErrorBoundary>
    );
  }

  if (locked) {
    return (
      <CrashErrorBoundary>
        <SafeAreaProvider>
          <LoginScreen onDone={unlock} />
        </SafeAreaProvider>
      </CrashErrorBoundary>
    );
  }

  return (
    <CrashErrorBoundary>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <AppNavigator isAuthenticated={!!token} />
          <StatusBar style="dark" />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </CrashErrorBoundary>
  );
}
