/**
 * Where app data is kept on the device (AsyncStorage). It is always the working copy:
 * src/sync pushes changes from it to the server and pulls other editors' changes into it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createJSONStorage } from 'zustand/middleware';

export const STORAGE_KEY = 'shavzak-data';

export const deviceStorage = createJSONStorage(() => AsyncStorage);
