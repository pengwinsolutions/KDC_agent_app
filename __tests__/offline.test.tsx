/** No internet: the full-screen cover, the mid-job banner, the catch-up on reconnect, and the loader. */
import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import NetInfo from '@react-native-community/netinfo';
import { OfflineOverlay } from '../src/components/agent';
import { ScreenHeader, OFFLINE_BANNER } from '../src/components/ui/Nav';
import { Loader } from '../src/components/ui/Loader';
import { useActiveRoute } from '../src/navigation/navigation';
import { applyNetState, OFFLINE_GRACE_MS, onReconnect, recheckConnection, useConnectivity } from '../src/store/connectivity';
import { useToastStore } from '../src/store/toast';
import { liveRequest, NO_INTERNET } from '../src/api/client';
import { useSession } from '../src/store/session';

const OFF = { isConnected: false, isInternetReachable: false };
const ON = { isConnected: true, isInternetReachable: true };

function texts(tree: ReactTestRenderer.ReactTestRenderer): string {
  const out: string[] = [];
  const walk = (n: any) => {
    if (n === null || n === undefined) return;
    if (typeof n === 'string') {
      out.push(n);
      return;
    }
    if (Array.isArray(n)) return n.forEach(walk);
    walk(n.children);
  };
  walk(tree.toJSON());
  return out.join(' ');
}

const mounted: ReactTestRenderer.ReactTestRenderer[] = [];
const create = (el: React.ReactElement) => {
  const t = ReactTestRenderer.create(el);
  mounted.push(t);
  return t;
};
afterEach(() => act(() => mounted.splice(0).forEach((t) => t.unmount())));

// The Back online toast clears itself after 2.4 s.
afterAll(() => new Promise<void>((r) => setTimeout(r, 2500)));

beforeEach(() => {
  act(() => {
    applyNetState(ON, true);
    useConnectivity.setState({ offline: false, checking: false });
    useToastStore.setState({ current: null });
  });
});

describe('offline cover', () => {
  it('shows when offline and hides when back online, with a toast and a job-list refresh', () => {
    useActiveRoute.setState({ name: 'home' });
    const refresh = jest.fn();
    const stop = onReconnect(refresh);
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = create(<OfflineOverlay />);
    });
    expect(tree.toJSON()).toBeNull();

    act(() => applyNetState(OFF, true));
    expect(texts(tree)).toContain('You’re offline');
    expect(texts(tree)).toContain('Try again');

    act(() => applyNetState(ON));
    expect(tree.toJSON()).toBeNull();
    expect(useToastStore.getState().current?.title).toBe('Back online');
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
  });

  it('waits out a brief drop, so nothing flashes at launch or on a network handover', () => {
    jest.useFakeTimers();
    try {
      act(() => applyNetState(OFF));
      expect(useConnectivity.getState().offline).toBe(false);
      act(() => {
        applyNetState(ON);
        jest.advanceTimersByTime(OFFLINE_GRACE_MS + 10);
      });
      expect(useConnectivity.getState().offline).toBe(false);
      act(() => applyNetState({ isConnected: true, isInternetReachable: null } as any));
      expect(useConnectivity.getState().offline).toBe(false);
      act(() => {
        applyNetState(OFF);
        jest.advanceTimersByTime(OFFLINE_GRACE_MS + 10);
      });
      expect(useConnectivity.getState().offline).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('Try again asks NetInfo for a fresh reading', async () => {
    act(() => applyNetState(OFF, true));
    (NetInfo.refresh as jest.Mock).mockResolvedValueOnce(ON);
    await act(async () => {
      await recheckConnection();
    });
    expect(NetInfo.refresh).toHaveBeenCalled();
    expect(useConnectivity.getState().offline).toBe(false);
  });
});

describe('mid-job screens', () => {
  const Stack = createNativeStackNavigator();
  const Header = () => <ScreenHeader title="Collect samples" />;
  async function mount(route: string) {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = create(
        <>
          <NavigationContainer>
            <Stack.Navigator screenOptions={{ headerShown: false }}>
              <Stack.Screen name={route} component={Header} />
            </Stack.Navigator>
          </NavigationContainer>
          <OfflineOverlay />
        </>,
      );
    });
    return tree;
  }

  it.each(['sample', 'test-details', 'collect-payment', 'delivery-details'])('%s shows the banner, not the cover', async (route) => {
    useActiveRoute.setState({ name: route });
    const tree = await mount(route);
    act(() => applyNetState(OFF, true));
    expect(texts(tree)).toContain(OFFLINE_BANNER);
    expect(texts(tree)).not.toContain('You’re offline');
    expect(texts(tree)).toContain('Collect samples');
    act(() => applyNetState(ON));
    expect(texts(tree)).not.toContain(OFFLINE_BANNER);
  });

  it('other screens get the cover and no banner', async () => {
    useActiveRoute.setState({ name: 'history' });
    const tree = await mount('history');
    act(() => applyNetState(OFF, true));
    expect(texts(tree)).toContain('You’re offline');
    expect(texts(tree)).not.toContain(OFFLINE_BANNER);
  });
});

it('a call that fails with the device offline says so plainly', async () => {
  const realFetch = global.fetch;
  global.fetch = jest.fn().mockRejectedValue(new TypeError('Network request failed')) as any;
  useSession.setState({ token: 'test-token' });
  try {
    act(() => applyNetState(OFF, true));
    expect(await liveRequest('GET', 'agent/bookings')).toMatchObject({ code: 1, message: NO_INTERNET, status: 0 });
  } finally {
    global.fetch = realFetch;
  }
});

it('Loader renders as a progress bar labelled Loading', () => {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    tree = create(
      <>
        <Loader />
        <Text>x</Text>
      </>,
    );
  });
  const bar = tree.root.find((n) => n.props?.accessibilityRole === 'progressbar' && typeof n.type === 'string');
  expect(bar.props.accessibilityLabel).toBe('Loading');
});
