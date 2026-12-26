import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { StrKey } from '@stellar/stellar-sdk';

interface Props {
  /** Called once, with a checksum-verified Stellar public key. */
  onScan: (address: string) => void;
  onClose: () => void;
}

/** Full-screen scanner for QR codes that contain a plain Stellar address. */
export function QRScanner({ onScan, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission, refreshPermission] = useCameraPermissions();
  const [error, setError] = useState<string | null>(null);
  // The camera keeps reporting the same code until it unmounts.
  const accepted = useRef(false);

  // Pick up a permission the user just granted in the system settings.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshPermission();
    });
    return () => subscription.remove();
  }, [refreshPermission]);

  const handleScanned = ({ data }: { data: string }) => {
    if (accepted.current) return;
    const address = data.trim();
    if (!StrKey.isValidEd25519PublicKey(address)) {
      setError('That QR code is not a valid Stellar address. Try another code.');
      return;
    }
    accepted.current = true;
    onScan(address);
  };

  const renderBody = () => {
    if (!permission) {
      return (
        <View style={styles.centered}>
          <ActivityIndicator color="#fff" accessibilityLabel="Checking camera permission" />
        </View>
      );
    }

    if (!permission.granted) {
      const { canAskAgain } = permission;
      return (
        <View style={styles.centered}>
          <Text style={styles.permissionTitle}>Camera access needed</Text>
          <Text style={styles.permissionText}>
            {canAskAgain
              ? 'Amana uses the camera to read the wallet address from a QR code. Nothing is recorded or uploaded.'
              : 'Camera access is turned off for Amana. Turn it on in Settings to scan a QR code, or type the address instead.'}
          </Text>
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() => void (canAskAgain ? requestPermission() : Linking.openSettings())}
            accessibilityRole="button"
            testID="qr-permission"
          >
            <Text style={styles.primaryBtnText}>{canAskAgain ? 'Continue' : 'Open Settings'}</Text>
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <>
        <CameraView
          style={styles.camera}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={handleScanned}
        />
        <Text
          style={[styles.hint, error !== null && styles.hintError, { paddingBottom: insets.bottom + 16 }]}
          accessibilityLiveRegion="polite"
        >
          {error ?? "Point the camera at the QR code in the seller's wallet app."}
        </Text>
      </>
    );
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">Scan wallet address</Text>
          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close scanner"
            testID="qr-close"
          >
            <Text style={styles.closeText}>Cancel</Text>
          </TouchableOpacity>
        </View>
        {renderBody()}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  title: { color: '#fff', fontSize: 18, fontWeight: '700' },
  closeBtn: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  closeText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  camera: { flex: 1 },
  hint: { color: '#fff', textAlign: 'center', fontSize: 14, paddingHorizontal: 16, paddingTop: 16 },
  hintError: { color: '#FCA5A5' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  permissionTitle: { color: '#fff', fontSize: 18, fontWeight: '700' },
  permissionText: { color: '#ddd', fontSize: 14, lineHeight: 20, textAlign: 'center' },
  primaryBtn: { marginTop: 8, backgroundColor: '#2d6a2d', borderRadius: 10, paddingVertical: 14, paddingHorizontal: 24 },
  primaryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
