/** App root: the error boundary's fallback and recovery, and the minimum-version check. */
import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { ErrorBoundary } from '../src/components/ui/ErrorBoundary';
import { compareVersions, isOutdated, APP_VERSION } from '../src/utils/version';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const texts = (t: ReactTestRenderer.ReactTestRenderer) => t.root.findAllByType(Text).map((n) => n.props.children).flat().join(' ');

test('a render error shows "Something went wrong", and Try again remounts the tree', async () => {
  let fail = true;
  const Boom = () => {
    if (fail) throw new Error('boom');
    return <Text>recovered</Text>;
  };
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
  });
  expect(texts(tree)).toContain('Something went wrong');
  expect(spy.mock.calls.some((c) => c[0] === '[ErrorBoundary]')).toBe(true);
  fail = false;
  const retry = tree.root.findAll((n) => typeof n.props.onClick === 'function')[0];
  await act(async () => retry.props.onClick());
  expect(texts(tree)).toContain('recovered');
  spy.mockRestore();
});

test('version check: older than the minimum must update; equal, newer or no minimum passes', () => {
  expect(compareVersions('1.10.0', '1.9')).toBe(1);
  expect(isOutdated('0.9.9', '1.0.0')).toBe(true);
  expect(isOutdated('1.0.0', '1.0.0')).toBe(false);
  expect(isOutdated('1.2.0', '1.0.0')).toBe(false);
  expect(isOutdated('1.0.0', null)).toBe(false);
  // The server's default minimum (1.0.0) must never lock out this build.
  expect(isOutdated(APP_VERSION, '1.0.0')).toBe(false);
});
