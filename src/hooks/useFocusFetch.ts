import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { Envelope } from '../domain/types';

/**
 * Screens fetch their own data every time they come into focus (spec 2.3: no
 * caching), with pull-to-refresh and a retryable error state. Coming back to the
 * app (from the dialer, maps or the lock screen) reloads the screen in view too,
 * and only the newest answer is kept: an older one (focus, push, reconnect) that
 * arrives late never overwrites it.
 */
export function useFocusFetch<T>(fetcher: () => Promise<Envelope<T>>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const loaded = useRef(false);
  const seq = useRef(0);
  const focused = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'silent') => {
    const mine = ++seq.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    const res = await fetchRef.current();
    // A newer load started meanwhile: its answer wins.
    if (mine !== seq.current) return res;
    if (res.code === 0) {
      setData((res.data ?? null) as T | null);
      setError(null);
      loaded.current = true;
    } else if (!loaded.current || mode !== 'silent') {
      setError(res.message || 'Couldn’t load. Please try again.');
    }
    setLoading(false);
    setRefreshing(false);
    return res;
  }, []);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      load(loaded.current ? 'silent' : 'initial');
      return () => {
        focused.current = false;
      };
    }, [load]),
  );

  // Back in the foreground: the job may have changed while the app was away.
  useEffect(() => {
    let last = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && last !== 'active' && focused.current) load('silent');
      last = next;
    });
    return () => sub.remove();
  }, [load]);

  return { data, setData, loading, refreshing, error, reload: load, refresh: () => load('refresh') };
}
