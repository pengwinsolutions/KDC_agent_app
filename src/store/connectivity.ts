/**
 * The device's connection, app-wide (spec 10.3). One NetInfo subscription feeds every screen:
 * the offline cover, the field-flow banner, the API client's offline message and the job lists'
 * catch-up refresh when the connection comes back.
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { showToast } from './toast';

/** A drop shorter than this (launch, a Wi-Fi to mobile handover) shows nothing. */
export const OFFLINE_GRACE_MS = 1200;

/** Offline only when the device says so: no network, or (once checked) no internet through it. */
export const isOfflineState = (s: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>) =>
  s.isConnected === false || s.isInternetReachable === false;

interface Connectivity {
  /** True once a drop has lasted past the grace period (or a Try again confirmed it). */
  offline: boolean;
  /** A Try again is checking the connection. */
  checking: boolean;
}

export const useConnectivity = create<Connectivity>(() => ({ offline: false, checking: false }));

const reconnectListeners = new Set<() => void>();
let graceTimer: ReturnType<typeof setTimeout> | null = null;
/** The latest reading, before the grace period: the API client's word for a failed call. */
let lastReadingOffline = false;

function clearGrace() {
  if (graceTimer) clearTimeout(graceTimer);
  graceTimer = null;
}

/** Applies a NetInfo reading; `now` skips the grace period (a Try again the agent asked for). */
export function applyNetState(s: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>, now = false) {
  lastReadingOffline = isOfflineState(s);
  if (lastReadingOffline) {
    if (useConnectivity.getState().offline) return;
    if (now) {
      clearGrace();
      useConnectivity.setState({ offline: true });
    } else {
      graceTimer ??= setTimeout(() => {
        graceTimer = null;
        useConnectivity.setState({ offline: true });
      }, OFFLINE_GRACE_MS);
    }
    return;
  }
  clearGrace();
  if (!useConnectivity.getState().offline) return;
  useConnectivity.setState({ offline: false });
  showToast('Back online', 'success');
  reconnectListeners.forEach((fn) => fn());
}

/** Starts following the connection; returns the unsubscribe. Called once by the app shell. */
export function startConnectivity() {
  const unsubscribe = NetInfo.addEventListener((s) => applyNetState(s));
  return () => {
    unsubscribe();
    clearGrace();
  };
}

/** Try again: asks the device for a fresh reading. */
export async function recheckConnection() {
  if (useConnectivity.getState().checking) return;
  useConnectivity.setState({ checking: true });
  try {
    applyNetState(await NetInfo.refresh(), true);
  } finally {
    useConnectivity.setState({ checking: false });
  }
}

/** Runs `fn` each time the connection comes back after a drop (e.g. to refresh a job list). */
export function onReconnect(fn: () => void) {
  reconnectListeners.add(fn);
  return () => {
    reconnectListeners.delete(fn);
  };
}

/** Hook form of onReconnect; always calls the latest `fn`. */
export function useOnReconnect(fn: () => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onReconnect(() => ref.current()), []);
}

/** Synchronous check for code outside React (the API client): the device has no connection now. */
export const isOffline = () => lastReadingOffline || useConnectivity.getState().offline;
