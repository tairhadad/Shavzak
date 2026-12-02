/**
 * Where app data is kept. Stage 2: on the device only (AsyncStorage).
 * Stage 5 replaces this adapter with Supabase sync without touching the screens.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createJSONStorage } from 'zustand/middleware';

export const STORAGE_KEY = 'shavzak-data';

export const deviceStorage = createJSONStorage(() => AsyncStorage);
