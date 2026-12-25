import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

// Session tokens and the driver device-binding id live in SecureStore
// (iOS Keychain / Android Keystore), never in plaintext AsyncStorage.
// AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: background location/push polling must
// read the token while the device is locked, but the entry must never migrate
// to another device via backup. (Expo v57 docs mark this constant deprecated
// in favour of AFTER_FIRST_UNLOCK, which would drop the device binding.)
const SECURE_KEYS = new Set(['kjapp_token', 'kjapp_refresh_token', 'kjapp_driver_token', 'kjapp_driver_installation_id_v1']);
const isSession = (key: string) => SECURE_KEYS.has(key);
const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
export const storage = {
  async getItem(key: string): Promise<string | null> {
    if (!isSession(key)) return AsyncStorage.getItem(key);
    const secure = await SecureStore.getItemAsync(key, options);
    if (secure) return secure;
    const legacy = await AsyncStorage.getItem(key);
    if (legacy) {
      // Migrate only after a successful protected write; never fall back to
      // storing a new JWT in plaintext if the native keystore is unavailable.
      await SecureStore.setItemAsync(key, legacy, options);
      await AsyncStorage.removeItem(key);
    }
    return legacy;
  },
  async setItem(key: string, value: string) {
    if (!isSession(key)) return AsyncStorage.setItem(key, value);
    await SecureStore.setItemAsync(key, value, options);
    await AsyncStorage.removeItem(key);
  },
  async removeItem(key: string) {
    if (!isSession(key)) return AsyncStorage.removeItem(key);
    await Promise.all([SecureStore.deleteItemAsync(key, options), AsyncStorage.removeItem(key)]);
  },
};
