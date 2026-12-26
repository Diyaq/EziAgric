import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';

const WALLET_ADDRESS_KEY = 'amana_wallet_address';

interface AuthState {
  token: string | null;
  walletAddress: string | null;
  isLoading: boolean;
  setToken: (token: string) => Promise<void>;
  setWalletAddress: (address: string) => void;
  getToken: () => Promise<string | null>;
  clearAuth: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  token: null,
  walletAddress: null,
  isLoading: true,

  setToken: async (token: string) => {
    await SecureStore.setItemAsync('amana_token', token);
    set({ token });
  },

  setWalletAddress: (address: string) => {
    set({ walletAddress: address });
    // Persisted so "my profile" still works after a cold start.
    void SecureStore.setItemAsync(WALLET_ADDRESS_KEY, address);
  },

  getToken: async () => {
    try {
      const token = await SecureStore.getItemAsync('amana_token');
      set({ token });
      if (token) {
        const walletAddress = await SecureStore.getItemAsync(WALLET_ADDRESS_KEY);
        if (walletAddress) set({ walletAddress });
      }
      return token;
    } catch (error) {
      console.error('Failed to retrieve token:', error);
      return null;
    }
  },

  clearAuth: async () => {
    await SecureStore.deleteItemAsync('amana_token');
    await SecureStore.deleteItemAsync(WALLET_ADDRESS_KEY);
    set({ token: null, walletAddress: null });
  },
}));
