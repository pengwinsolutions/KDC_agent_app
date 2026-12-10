import { useEffect, useState } from 'react';
import type { AgentProfile } from '../domain/types';
import type { WorkTab } from '../navigation/routes';

/**
 * Which list Home and History show. Agents with both skills switch between them; agents with
 * one see only theirs. Until the profile loads, the asked-for tab (a push opens Deliveries).
 * `activeDeliveries`: deliveries still out count as the delivery skill, so a parcel the agent
 * carries never disappears when operations change their skills mid-run. `activeBookings` does the same for
 * lab collections still assigned to the agent.
 */
export function useWorkTab(me: AgentProfile | null, asked?: WorkTab, activeDeliveries = 0, activeBookings = 0) {
  const [chosen, setTab] = useState<WorkTab>(asked ?? 'collections');
  useEffect(() => {
    if (asked) setTab(asked);
  }, [asked]);
  const services = me?.services;
  const collects = !services || services.includes('sample_collection') || activeBookings > 0;
  const delivers = Boolean(services?.includes('medicine_delivery')) || activeDeliveries > 0;
  const tab: WorkTab = !services ? chosen : delivers && !collects ? 'deliveries' : !delivers ? 'collections' : chosen;
  return { tab, setTab, both: collects && delivers };
}
