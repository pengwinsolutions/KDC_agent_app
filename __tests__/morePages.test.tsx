/** History "Load older": pages after the first, without repeats, ending when nothing new comes. */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { useMorePages } from '../src/hooks/useMorePages';

type Row = { id: string };
const rows = (from: number, n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: String(from + i) }));
const key = (r: Row) => r.id;

async function mount(first: Row[], pages: Record<number, Row[]>) {
  let out!: ReturnType<typeof useMorePages<Row>>;
  const fetchPage = jest.fn(async (page: number) => ({ code: 0, data: pages[page] ?? [] }));
  const Probe = () => {
    out = useMorePages(first, fetchPage, key, 3);
    return null;
  };
  await act(async () => {
    ReactTestRenderer.create(<Probe />);
  });
  return { get: () => out, fetchPage };
}

it('offers more after a full first page and appends the next one', async () => {
  const h = await mount(rows(1, 3), { 2: rows(4, 2) });
  expect(h.get().more).toBe(true);
  await act(async () => void (await h.get().loadMore()));
  expect(h.fetchPage).toHaveBeenCalledWith(2);
  expect(h.get().list.map(key)).toEqual(['1', '2', '3', '4', '5']);
  expect(h.get().more).toBe(false);
});

it('stops when a page repeats what is shown (a server that does not page)', async () => {
  const h = await mount(rows(1, 3), { 2: rows(1, 3) });
  await act(async () => void (await h.get().loadMore()));
  expect(h.get().list).toHaveLength(3);
  expect(h.get().more).toBe(false);
});

it('offers nothing more after a short first page', async () => {
  const h = await mount(rows(1, 2), {});
  expect(h.get().more).toBe(false);
});
