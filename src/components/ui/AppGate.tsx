import React from 'react';
import { AppState, Linking, View } from 'react-native';
import { Div } from '../primitives/index';
import { AlertTriangle } from '../primitives/icons';
import { Button } from './Button';
import { StateBlock } from './Feedback';
import { API_CONFIG, liveRequest } from '../../api/client';
import { APP_VERSION, isOutdated } from '../../utils/version';

interface VersionConfig {
  app?: { minVersion?: string | null; websiteUrl?: string | null };
}

/**
 * Live: stops the app when the server says this version is too old (GET /config/public?app=agent
 * → app.minVersion), checked on launch and whenever the app comes back to the foreground.
 * A failed check never blocks the app.
 */
export function AppGate({ children }: { children: React.ReactNode }) {
  const [cfg, setCfg] = React.useState<VersionConfig['app']>();
  React.useEffect(() => {
    if (API_CONFIG.useMock) return;
    let alive = true;
    const load = () => {
      void (liveRequest<VersionConfig>('GET', 'config/public?app=agent', undefined, { auth: false }).then((r) => (r.code === 0 ? r.data : null)))
        .then((c) => alive && c?.app && setCfg(c.app))
        .catch(() => undefined);
    };
    load();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && load());
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  if (!isOutdated(APP_VERSION, cfg?.minVersion)) return <>{children}</>;
  const websiteUrl = cfg?.websiteUrl;
  return (
    <View style={{ flex: 1, backgroundColor: 'white', justifyContent: 'center' }}>
      <Div className="px-6">
        <StateBlock
          icon={<AlertTriangle className="h-[28px] w-[28px]" strokeWidth={1.9} />}
          tone="brand"
          title="Please update KDC+"
          body={`This version (${APP_VERSION}) is no longer supported. Update the app from the App Store or Google Play to continue (version ${cfg?.minVersion} or later).`}
          primary={
            websiteUrl ? (
              <Button variant="tertiary" onClick={() => void Linking.openURL(websiteUrl).catch(() => undefined)}>
                Open the KDC+ website
              </Button>
            ) : undefined
          }
        />
      </Div>
    </View>
  );
}
