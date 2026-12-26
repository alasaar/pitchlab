"use client";

import { create } from "zustand";
import type { ClipAnalysis } from "@/lib/types";

export type DraftStatus = "queued" | "analyzing" | "done" | "error";

export interface DraftItem {
  /** local draft id (nanoid-ish, not the server clip id) */
  id: string;
  file: File | null;
  name: string;
  thumb: string;
  status: DraftStatus;
  error?: string;
  analysis?: ClipAnalysis;
}

interface DraftState {
  queue: DraftItem[];
  activeId: string | null;
  /** File handed over from another module (Live Coach recording) — consumed by the Kick Lab on mount. */
  pendingFile: { file: File; name: string } | null;
  add: (item: DraftItem) => void;
  update: (id: string, patch: Partial<DraftItem>) => void;
  remove: (id: string) => void;
  setActive: (id: string | null) => void;
  clearDone: () => void;
  setPendingFile: (v: { file: File; name: string } | null) => void;
}

/** In-memory session draft (Files are not persistable). */
export const useDraftStore = create<DraftState>((set) => ({
  queue: [],
  activeId: null,
  pendingFile: null,
  add: (item) =>
    set((s) => ({ queue: [item, ...s.queue.filter((q) => q.id !== item.id)], activeId: item.id })),
  update: (id, patch) =>
    set((s) => ({ queue: s.queue.map((q) => (q.id === id ? { ...q, ...patch } : q)) })),
  remove: (id) =>
    set((s) => ({
      queue: s.queue.filter((q) => q.id !== id),
      activeId: s.activeId === id ? null : s.activeId,
    })),
  setActive: (id) => set({ activeId: id }),
  clearDone: () => set((s) => ({ queue: s.queue.filter((q) => q.status !== "done") })),
  setPendingFile: (v) => set({ pendingFile: v }),
}));

/** Small local id generator (no deps). */
export function draftId(): string {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
