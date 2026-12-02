/** Back: a header's `backTo` returns to that screen instead of stacking a copy of it. */
import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { NavigationContainer, CommonActions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { navigationRef, useNav, type NavState } from '../src/navigation/navigation';
import { useSession } from '../src/store/session';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

let nav!: NavState;
const Probe = () => {
  nav = useNav();
  return <Text>probe</Text>;
};
const Plain = () => <Text>plain</Text>;
const names = () => (navigationRef.getRootState()?.routes ?? []).map((r) => r.name);

async function mount() {
  const Stack = createNativeStackNavigator();
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="home" component={Plain} />
          <Stack.Screen name="history" component={Plain} />
          <Stack.Screen name="test-details" component={Probe} />
          <Stack.Screen name="login" component={Probe} />
        </Stack.Navigator>
      </NavigationContainer>,
    );
  });
  return tree;
}

test('backTo pops to Home already in the stack', async () => {
  const tree = await mount();
  await act(async () => navigationRef.dispatch(CommonActions.reset({ index: 2, routes: [{ name: 'home' }, { name: 'history' }, { name: 'test-details' }] })));
  await act(async () => nav.backTo('home'));
  expect(names()).toEqual(['home']);
  act(() => tree.unmount());
});

test('backTo starts over from Home when it is not in the stack (opened from a push)', async () => {
  const tree = await mount();
  await act(async () => navigationRef.dispatch(CommonActions.reset({ index: 0, routes: [{ name: 'test-details' }] })));
  await act(async () => nav.backTo('home'));
  expect(names()).toEqual(['home']);
  act(() => tree.unmount());
});

test('back with no history goes Home only when signed in', async () => {
  const tree = await mount();
  useSession.setState({ token: null } as never);
  await act(async () => navigationRef.dispatch(CommonActions.reset({ index: 0, routes: [{ name: 'login' }] })));
  await act(async () => nav.back());
  expect(names()).toEqual(['login']);
  useSession.setState({ token: 't' } as never);
  await act(async () => navigationRef.dispatch(CommonActions.reset({ index: 0, routes: [{ name: 'test-details' }] })));
  await act(async () => nav.back());
  expect(names()).toEqual(['home']);
  act(() => tree.unmount());
});

test('Android back on a screen whose header goes back to Home does what the header’s back does', async () => {
  const { BackHandler } = require('react-native');
  const { ScreenHeader } = require('../src/components/ui/Nav');
  const listeners: (() => boolean)[] = [];
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_: string, fn: () => boolean) => {
    listeners.push(fn);
    return { remove: () => listeners.splice(listeners.indexOf(fn), 1) };
  }) as never);
  const WithHeader = () => <ScreenHeader title="Collection" backTo="home" />;
  const Stack = createNativeStackNavigator();
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="home" component={Plain} />
          <Stack.Screen name="booking-details" component={Plain} />
          <Stack.Screen name="test-details" component={WithHeader} />
        </Stack.Navigator>
      </NavigationContainer>,
    );
  });
  await act(async () => navigationRef.dispatch(CommonActions.reset({ index: 2, routes: [{ name: 'home' }, { name: 'booking-details' }, { name: 'test-details' }] })));
  expect(listeners.length).toBeGreaterThan(0);
  let handled = false;
  await act(async () => {
    handled = listeners[listeners.length - 1]();
  });
  expect(handled).toBe(true);
  expect(names()).toEqual(['home']);
  spy.mockRestore();
  act(() => tree.unmount());
});
