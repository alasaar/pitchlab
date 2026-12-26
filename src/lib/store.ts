"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface OverlayToggles {
  skeleton: boolean;
  trail: boolean;
  angles: boolean;
  phase: boolean;
  hud: boolean;
}

/** Real-by-default overlay unlocks (all three run ON-DEVICE now; the SAM 3.1
 *  worker upgrades them to cloud-quality segmentation when connected). */
export interface EngineOverlayToggles {
  /** player mask: real MediaPipe matting; SAM 3.1 concept masks when connected */
  mask: boolean;
  /** auto-crop follow camera locked to the real mask bbox */
  followCam: boolean;
  /** ball marker + trail from the measured track (est ghost only as fallback) */
  ballTrack: boolean;
  /** EdgeTAM pixel-perfect ball masks (WebGPU, one-time 36.7 MB model) */
  ballMask: boolean;
}

interface AppState {
  activeAthleteId: string | null;
  poseModel: "lite" | "full";
  overlay: OverlayToggles;
  voiceOn: boolean;
  commandOpen: boolean;
  /* ---- run 3 ---- */
  /** which engine the Kick Lab analyzes with: auto (best available), the
   *  remote PitchLab Engine, or on-device MediaPipe */
  analysisEngine: "auto" | "local" | "remote";
  engineOverlay: EngineOverlayToggles;
  setActiveAthlete: (id: string | null) => void;
  setPoseModel: (m: "lite" | "full") => void;
  setOverlay: (patch: Partial<OverlayToggles>) => void;
  toggleOverlay: (key: keyof OverlayToggles) => void;
  setVoiceOn: (v: boolean) => void;
  setCommandOpen: (v: boolean) => void;
  setAnalysisEngine: (e: "auto" | "local" | "remote") => void;
  setEngineOverlay: (patch: Partial<EngineOverlayToggles>) => void;
}

/** App-wide preferences, persisted to localStorage ("pitchlab-app"). */
export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      activeAthleteId: null,
      // MediaPipe Full by default: the Lite landmarker loses the player on
      // fast/motion-blurred swing frames (empty landmarks -> frozen 3D Lab
      // body, degraded cues). Full is ~2x slower and worth it.
      poseModel: "full",
      overlay: { skeleton: true, trail: true, angles: true, phase: true, hud: true },
      voiceOn: true,
      commandOpen: false,
      /* run 5: Auto is the default — identical to on-device until a remote
         engine is connected and healthy, then upgrades automatically. */
      analysisEngine: "auto",
      engineOverlay: { mask: false, followCam: false, ballTrack: true, ballMask: true },
      setActiveAthlete: (id) => set({ activeAthleteId: id }),
      setPoseModel: (m) => set({ poseModel: m }),
      setOverlay: (patch) => set((s) => ({ overlay: { ...s.overlay, ...patch } })),
      toggleOverlay: (key) =>
        set((s) => ({ overlay: { ...s.overlay, [key]: !s.overlay[key] } })),
      setVoiceOn: (v) => set({ voiceOn: v }),
      setCommandOpen: (v) => set({ commandOpen: v }),
      setAnalysisEngine: (e) => set({ analysisEngine: e }),
      setEngineOverlay: (patch) => set((s) => ({ engineOverlay: { ...s.engineOverlay, ...patch } })),
    }),
    {
      name: "pitchlab-app",
      version: 2,
      migrate: (state) => {
        const s = (state ?? {}) as Record<string, unknown>;
        // v0 stored analysisEngine "local" | "remote". "local" was only ever
        // the old default (identical behavior to "auto" with no engines), so
        // upgrade it; an explicit "remote" choice is respected.
        if (s.analysisEngine === "local") s.analysisEngine = "auto";
        // v1 engineOverlay lacked ballMask (EdgeTAM pixel masks) — default it on
        const overlay = s.engineOverlay as Record<string, unknown> | undefined;
        if (overlay && typeof overlay.ballMask !== "boolean") overlay.ballMask = true;
        return s as object | undefined;
      },
    },
  ),
);
