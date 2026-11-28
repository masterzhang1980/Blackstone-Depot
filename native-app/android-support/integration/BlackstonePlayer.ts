import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface PlaybackState {
  episodeId: string | null;
  /** Seconds, including fractional seconds. duration=0 while unknown. */
  position: number;
  duration: number;
  /** True when paused, suppressed by audio focus, ended, stopped or errored. */
  paused: boolean;
  ended: boolean;
  buffering: boolean;
  /** Sanitized code only; absent after successful load/recovery. */
  error?: string;
  /** False after process recreation until load with fresh auth; no implicit audio resumption. */
  loaded: boolean;
  title?: string;
  channel?: string;
  volume?: number;
  sleepDeadline?: number;
}

export interface BlackstonePlayerPlugin {
  /** Loads paused. Omit position to restore this episode's native bookmark; 0 starts over. */
  load(options: {
    url: string;
    episodeId: string;
    title: string;
    channel: string;
    position?: number;
    volume: number;
    /** Raw token or 'Bearer <token>'; RAM only, never a query param. */
    authorization?: string;
  }): Promise<PlaybackState>;
  play(): Promise<PlaybackState>;
  pause(): Promise<PlaybackState>;
  seek(options: { position: number }): Promise<PlaybackState>;
  setVolume(options: { volume: number }): Promise<PlaybackState>;
  stop(): Promise<PlaybackState>;
  getState(): Promise<PlaybackState>;
  setSleepTimer(options: { deadline: number }): Promise<PlaybackState>;
  addListener(eventName: 'playbackState', listener: (state: PlaybackState) => void): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

export const BlackstonePlayer = registerPlugin<BlackstonePlayerPlugin>('BlackstonePlayer');
