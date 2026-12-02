import { DEFAULT_SETTINGS } from '@shavzak/scheduler';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AppData } from './model';
import { STORAGE_KEY, deviceStorage } from './storage';

export const EMPTY_DATA: AppData = {
  platoons: [],
  soldiers: [],
  tasks: [],
  availability: [],
  constraints: [],
  settings: DEFAULT_SETTINGS,
  schedules: {},
};

interface AppState {
  data: AppData;
  hydrated: boolean;
  /** apply a pure operation from ops.ts */
  update: (fn: (d: AppData) => AppData) => void;
  reset: () => void;
}

export const useApp = create<AppState>()(
  persist(
    (set) => ({
      data: EMPTY_DATA,
      hydrated: false,
      update: (fn) => set((s) => ({ data: fn(s.data) })),
      reset: () => set({ data: EMPTY_DATA }),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: deviceStorage,
      partialize: (s) => ({ data: s.data }) as AppState,
      onRehydrateStorage: () => () => useApp.setState({ hydrated: true }),
      merge: (persisted, current) => {
        const p = (persisted as Partial<AppState> | undefined)?.data;
        if (!p) return current;
        // new settings fields get their defaults
        return { ...current, data: { ...EMPTY_DATA, ...p, settings: { ...DEFAULT_SETTINGS, ...p.settings, weights: { ...DEFAULT_SETTINGS.weights, ...p.settings?.weights } } } };
      },
    },
  ),
);

export const useData = () => useApp((s) => s.data);
export const useUpdate = () => useApp((s) => s.update);
