import { useCallback, useState } from 'react';
import * as Location from 'expo-location';

/** A position fix in the shape sent with an evidence submission. */
export interface EvidenceLocation {
  latitude: number;
  longitude: number;
  /** Radius of uncertainty in metres, when the device reports one. */
  accuracy: number | null;
  /** ISO-8601 time of the fix. */
  capturedAt: string;
}

export type LocationPermission = 'undetermined' | 'granted' | 'denied';

const LOCATION_TIMEOUT_MS = 10_000;

export interface UseLocationResult {
  permission: LocationPermission;
  /** Asks for foreground location access and returns whether it was granted. */
  requestPermission: () => Promise<boolean>;
  /** Takes a fresh fix; resolves null when none is available in time. */
  getLocation: () => Promise<EvidenceLocation | null>;
}

export function useLocation(): UseLocationResult {
  const [permission, setPermission] = useState<LocationPermission>('undetermined');

  const requestPermission = useCallback(async (): Promise<boolean> => {
    try {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      setPermission(granted ? 'granted' : 'denied');
      return granted;
    } catch {
      setPermission('denied');
      return false;
    }
  }, []);

  const getLocation = useCallback(async (): Promise<EvidenceLocation | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // A cached last-known position is deliberately not used as a fallback:
      // it could place the evidence somewhere it was not recorded.
      const position = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), LOCATION_TIMEOUT_MS);
        }),
      ]);
      if (!position) return null;
      return {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        capturedAt: new Date(position.timestamp).toISOString(),
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }, []);

  return { permission, requestPermission, getLocation };
}
