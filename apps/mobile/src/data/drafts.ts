import type { NewConstraint } from '@shavzak/scheduler';
import { create } from 'zustand';

/** Hand-off of an unsaved constraint (e.g. from the assistant's "ערוך") to the constraint form. Not persisted. */
export const useDrafts = create<{ constraint: (NewConstraint & { originalText?: string }) | null; setConstraint: (c: NewConstraint | null) => void }>((set) => ({
  constraint: null,
  setConstraint: (constraint) => set({ constraint }),
}));
