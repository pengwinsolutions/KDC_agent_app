import React from 'react';
import { View } from 'react-native';
import { Div } from '../primitives/index';
import { AlertTriangle } from '../primitives/icons';
import { Button } from './Button';
import { StateBlock } from './Feedback';

/**
 * Last line of defence: a render error anywhere below shows a "Try again" screen instead of a
 * blank, frozen app. "Try again" remounts the tree. Crash reporting (Crashlytics) isn't installed;
 * shortcut: errors go to console.error only, wire a crash reporter here once one is added.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={{ flex: 1, backgroundColor: 'white', justifyContent: 'center' }}>
        <Div className="px-6">
          <StateBlock
            icon={<AlertTriangle className="h-[28px] w-[28px]" strokeWidth={1.9} />}
            tone="critical"
            title="Something went wrong"
            body="KDC+ hit an unexpected problem. Try again, and if it keeps happening, close and reopen the app."
            primary={<Button onClick={() => this.setState({ failed: false })}>Try again</Button>}
          />
        </Div>
      </View>
    );
  }
}
