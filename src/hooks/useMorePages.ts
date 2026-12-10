import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Envelope } from '../domain/types';
import { showToast } from '../store/toast';

/**
 * "Load more" for a history list whose first page comes from useFocusFetch. The server sends
 * `pageSize` rows a page, newest first: a full page means there may be more. Rows already shown
 * are never repeated, and a page that adds nothing new ends the list (a server that doesn't page
 * yet answers every page with the first one).
 */
export function useMorePages<T>(first: T[] | null, fetchPage: (page: number) => Promise<Envelope<T[]>>, keyOf: (row: T) => string, pageSize: number) {
  const [extra, setExtra] = useState<T[]>([]);
  const [page, setPage] = useState(1);
  const [ended, setEnded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const busy = useRef(false);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  // A fresh first page (focus, pull to refresh): start over from it.
  useEffect(() => {
    setExtra([]);
    setPage(1);
    setEnded(false);
  }, [first]);

  const list = useMemo(() => {
    const rows = first ?? [];
    const seen = new Set(rows.map(keyOf));
    return [...rows, ...extra.filter((r) => !seen.has(keyOf(r)))];
  }, [first, extra, keyOf]);
  const more = !ended && (first?.length ?? 0) >= pageSize;

  const loadMore = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoadingMore(true);
    const next = page + 1;
    const res = await fetchRef.current(next);
    busy.current = false;
    setLoadingMore(false);
    if (res.code !== 0) {
      showToast(res.message || 'Couldn’t load more. Please try again.', 'critical');
      return;
    }
    const got = res.data ?? [];
    const known = new Set(list.map(keyOf));
    const fresh = got.filter((r) => !known.has(keyOf(r)));
    setExtra((x) => [...x, ...fresh]);
    setPage(next);
    if (!fresh.length || got.length < pageSize) setEnded(true);
  }, [page, list, keyOf, pageSize]);

  return { list, more, loadingMore, loadMore };
}
