/** Which list Home shows: deliveries still out stay visible whatever the agent's skills say now. */
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { useWorkTab } from '../src/hooks/useWorkTab';
import type { AgentProfile } from '../src/domain/types';

const me = (services: AgentProfile['services']): AgentProfile => ({ name: 'Ravi', email: '', mobile: '', agent_code: 'KDC-AG-1', city: '', services });

function tabOf(profile: AgentProfile, asked?: 'collections' | 'deliveries', active = 0, activeBookings = 0) {
  let out: ReturnType<typeof useWorkTab> | undefined;
  const Probe = () => {
    out = useWorkTab(profile, asked, active, activeBookings);
    return null;
  };
  ReactTestRenderer.act(() => {
    ReactTestRenderer.create(<Probe />);
  });
  return out!;
}

it('a collection-only agent sees collections; with deliveries still out, they can switch to them', () => {
  expect(tabOf(me(['sample_collection']), 'deliveries')).toMatchObject({ tab: 'collections', both: false });
  expect(tabOf(me(['sample_collection']), 'deliveries', 2)).toMatchObject({ tab: 'deliveries', both: true });
});

it('agents with no delivery skill and nothing out never see deliveries; delivery agents always do', () => {
  expect(tabOf(me(['medicine_delivery']))).toMatchObject({ tab: 'deliveries', both: false });
  expect(tabOf(me([]), undefined, 1)).toMatchObject({ tab: 'deliveries', both: false });
});

it('a delivery-only agent with lab collections still assigned keeps seeing them', () => {
  expect(tabOf(me(['medicine_delivery']), 'collections', 0, 1)).toMatchObject({ tab: 'collections', both: true });
  expect(tabOf(me(['medicine_delivery']), 'collections')).toMatchObject({ tab: 'deliveries', both: false });
});
