/** Splash, Login (agent ID and password), first-time password and OTP (spec 4.1–4.3). */
import React, { useEffect, useRef, useState } from 'react';
import { MOBILE_FIELD_MAX, mobileInput, mobileProblem } from '../utils/mobileInput';
import { Linking } from 'react-native';
import { Btn, Div, P, Span, TextField } from '../components/primitives/index';
import { FlaskConical, Info, Lock, Phone, ShieldCheck } from '../components/primitives/icons';
import { Screen, DEVICE, solidBarInset } from '../components/ui/Screen';
import { Button } from '../components/ui/Button';
import { Loader } from '../components/ui/Loader';
import { OtpInput } from '../components/ui/Inputs';
import { EcgLine, Logo } from '../components/ui/Logo';
import { isDevLaunch, useNav, useParams } from '../navigation/navigation';
import { useSession } from '../store/session';
import { Auth, LIVE } from '../api/endpoints';
import { endSession, rearmLogout, restoreSession } from '../api/client';
import { showToast } from '../store/toast';
import { openLegal } from '../domain/legal';
import { useAppConfig } from '../store/appConfig';
import { AGENT_MOBILE, DEMO_PASSWORD } from '../mock-data/seed';

/** "For field agents" — the mark that separates this build from the other KDC+ apps. */
export function AgentMark({ small = false }: { small?: boolean }) {
  return small ? (
    <Span className="rounded-[7px] bg-ink-900 px-2 py-[4px] text-[9.5px] font-bold uppercase tracking-[.12em] text-white">For Agents</Span>
  ) : (
    <Span className="inline-flex flex-row items-center gap-2 rounded-chip bg-ink-900 px-3.5 py-[7px]">
      <FlaskConical className="h-[13px] w-[13px] text-white" strokeWidth={2.3} />
      <Span className="text-[11.5px] font-bold uppercase tracking-[.14em] text-white">For Field Agents</Span>
    </Span>
  );
}

/* ============================================================ Splash */

export function SplashScreen() {
  const nav = useNav();
  useEffect(() => {
    useSession.getState().ensureInstallId();
    if (isDevLaunch()) return;
    let alive = true;
    const started = Date.now();
    // Live: the access token is in memory only; the Keychain's refresh token restores it.
    // A Keychain error must not leave the agent on the splash: sign in again instead.
    restoreSession()
      .catch(() => 'signed-out' as const)
      .then((state) => {
        const wait = Math.max(0, (state === 'signed-out' ? 2000 : 900) - (Date.now() - started));
        setTimeout(() => alive && nav.resetTo(state === 'signed-out' ? 'login' : 'home'), wait);
      });
    return () => {
      alive = false;
    };
  }, [nav]);
  return (
    <Screen background="bg-white" padTop={false} padBottom={false}>
      <Div className="relative h-full w-full flex-col items-center justify-center bg-clinical">
        <Div className="flex-col items-center">
          <Logo variant="wordmark" width={206} className="animate-riseIn" />
          <Div className="mt-2 h-[24px]">
            <EcgLine animate width={250} height={24} stroke="#0068C8" />
          </Div>
          <P className="mt-1 text-[16px] font-semibold tracking-[-0.2px] text-vital-600">Your health in your hands</P>
          <Div className="mt-6">
            <AgentMark />
          </Div>
          <Div className="mt-10">
            <Loader size="md" accessibilityLabel="Starting KDC+ Agent" />
          </Div>
        </Div>
        <Div className="absolute inset-x-0 flex-col items-center" style={{ bottom: DEVICE.safeBottom + 28 + solidBarInset() }}>
          <P className="text-micro font-medium uppercase tracking-[.12em] text-ink-300">KDC Healthcare · India</P>
        </Div>
      </Div>
    </Screen>
  );
}

/* ============================================================= Login */

/** A labelled box with an icon; `secret`: a password with Show/Hide. */
function LoginField({ label, icon: Icon, value, onChange, placeholder, secret, error, onSubmit, autoFocus, mobile }: { label: string; icon: React.ComponentType<any>; value: string; onChange: (v: string) => void; placeholder: string; secret?: boolean; error?: boolean; onSubmit?: () => void; autoFocus?: boolean; mobile?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <Div className="mt-5">
      <P className="text-body-sm font-semibold text-ink-600">{label}</P>
      <Div className={`mt-2 flex-row h-[56px] items-center rounded-ctl bg-white px-4 ring-[1.5px] ring-inset ${error ? 'ring-critical-600' : 'ring-ink-200'}`}>
        <Icon className="mr-3 h-[17px] w-[17px] text-ink-400" strokeWidth={2.2} />
        {mobile ? <Span className="mr-3 shrink-0 border-r border-ink-200 pr-3 font-display text-[16px] font-bold text-ink-900">+91</Span> : null}
        <TextField
          {...(mobile ? { inputMode: 'numeric', keyboardType: 'number-pad', maxLength: MOBILE_FIELD_MAX } : {})}
          type={secret && !shown ? 'password' : 'text'}
          value={value}
          placeholder={placeholder}
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={secret ? 'password' : 'username'}
          textContentType={secret ? 'password' : 'username'}
          autoFocus={autoFocus}
          returnKeyType={onSubmit ? 'go' : 'next'}
          onChangeText={onChange}
          onSubmitEditing={onSubmit}
          className="h-full min-w-0 flex-1 bg-transparent text-[17px] font-semibold text-ink-900 placeholder:text-ink-300"
        />
        {secret ? (
          <Span className="ml-2 px-1 py-2 text-body-sm font-bold text-brand-600" accessibilityRole="button" onPress={() => setShown((x) => !x)}>
            {shown ? 'Hide' : 'Show'}
          </Span>
        ) : null}
      </Div>
    </Div>
  );
}

export function LoginScreen() {
  const nav = useNav();
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const support = useAppConfig((c) => c.supportPhone);

  const submit = async () => {
    if (busy) return;
    const problem = mobileProblem(mobile);
    if (problem) return setError(problem);
    if (!password) return setError('Enter your password');
    setError(null);
    setBusy(true);
    const res = await Auth.login(mobile, password);
    setBusy(false);
    if (res.code === 0 && res.data?.token) {
      useSession.getState().setToken(res.data.token);
      rearmLogout();
      // The password KDC+ operations gave is changed before anything else.
      if (res.data.mustChangePassword) nav.resetTo('set-password', { current: password });
      else nav.resetTo('home');
    } else {
      // The server's reason: wrong ID or password, locked after too many tries, inactive account, offline.
      setError(res.message || 'Couldn’t sign in. Please try again.');
      setPassword('');
    }
  };

  return (
    <Screen background="bg-white" padBottom={false}>
      <Div className="flex-1 flex-col px-6">
        <Div className="flex-row items-center gap-2.5 pt-5">
          <Logo variant="wordmark" width={74} />
          <AgentMark small />
        </Div>

        <P className="mt-9 font-display text-[30px] font-extrabold leading-[35px] tracking-[-0.7px] text-ink-900">Agent Login</P>
        <P className="mt-2.5 text-body-lg leading-[23px] text-ink-500">Sign in with your registered mobile number and the password KDC+ operations gave you.</P>

        <LoginField label="Mobile number" icon={Phone} mobile value={mobile} onChange={(v) => { setMobile(mobileInput(v)); setError(null); }} placeholder="10-digit mobile" error={Boolean(error)} />
        <LoginField label="Password" icon={Lock} value={password} onChange={(v) => { setPassword(v); setError(null); }} placeholder="Your password" secret error={Boolean(error)} onSubmit={submit} />
        {error && <P className="mt-2 text-caption text-critical-600" accessibilityLiveRegion="polite">{error}</P>}

        <Div className="mt-6">
          <Button onClick={submit} loading={busy}>
            {busy ? 'Signing in...' : 'Sign in'}
          </Button>
        </Div>

        <Div className="mt-6 rounded-tile bg-ink-50 p-4">
          <Div className="flex-row items-start gap-3">
            <Info className="mt-[1px] h-[16px] w-[16px] shrink-0 text-ink-500" strokeWidth={2.1} />
            <Div className="min-w-0 flex-1">
              <P className="text-body-sm font-bold text-ink-900">Forgot your password or new here?</P>
              <P className="mt-0.5 text-body-sm leading-[19px] text-ink-600">
                KDC+ operations registers agents and resets passwords{support ? ': call ' : '.'}
                {support ? (
                  <Span className="font-semibold text-brand-600" accessibilityRole="link" onPress={() => Linking.openURL(`tel:${support}`)}>{support}</Span>
                ) : null}
              </P>
            </Div>
          </Div>
        </Div>

        {/* Demo builds only: the mock backend's registered agent. */}
        {!LIVE ? (
          <P className="mt-4 text-center text-caption text-ink-400">
            Demo account: {AGENT_MOBILE.replace(/(\d{5})(\d{5})/, '$1 $2')} · {DEMO_PASSWORD}
          </P>
        ) : null}

        <Div className="mt-auto pb-4 pt-8" style={{ paddingBottom: 16 + solidBarInset() }}>
          <Div className="flex-row items-center justify-center gap-5">
            <Div className="flex-row items-center gap-1.5">
              <ShieldCheck className="h-[14px] w-[14px] text-vital-600" strokeWidth={2.2} />
              <Span className="text-body-sm text-ink-500">Verified agents</Span>
            </Div>
            <Div className="flex-row items-center gap-1.5">
              <Lock className="h-[14px] w-[14px] text-vital-600" strokeWidth={2.2} />
              <Span className="text-body-sm text-ink-500">Encrypted</Span>
            </Div>
          </Div>
          <P className="mt-3 text-center text-caption leading-[17px] text-ink-400">
            By continuing you agree to the{' '}
            <Span className="font-semibold text-ink-700 underline" accessibilityRole="link" onPress={() => openLegal('terms')}>Terms & Conditions</Span>
            {' '}and{' '}
            <Span className="font-semibold text-ink-700 underline" accessibilityRole="link" onPress={() => openLegal('privacy')}>Privacy Policy</Span>.
          </P>
        </Div>
      </Div>
    </Screen>
  );
}

/* ====================================================== Set password */

const MIN_PASSWORD = 8;

/**
 * First sign-in (or after operations resets it): the temporary password is replaced before any work.
 * With `change` (from Profile) the agent swaps their own password and comes back.
 */
export function SetPasswordScreen() {
  const nav = useNav();
  const params = useParams<'set-password'>();
  const given = params?.current;
  const change = Boolean(params?.change);
  const [current, setCurrent] = useState(given ?? '');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    if (!current) return setError(change ? 'Enter your current password' : 'Enter the temporary password you were given');
    if (next.length < MIN_PASSWORD) return setError(`Your new password needs at least ${MIN_PASSWORD} characters`);
    if (next === current) return setError(change ? 'Choose a password different from your current one' : 'Choose a password different from the temporary one');
    if (next !== again) return setError('The two new passwords don’t match');
    setError(null);
    setBusy(true);
    const res = await Auth.changePassword(current, next);
    setBusy(false);
    if (res.code !== 0) return setError(res.message || 'Couldn’t change the password. Please try again.');
    showToast(change ? 'Password changed' : 'Password set. Use it to sign in from now on.', 'success');
    if (change) nav.back();
    else nav.resetTo('home');
  };

  const signOut = () => {
    endSession().catch(() => undefined);
    nav.resetTo('login');
  };

  return (
    <Screen background="bg-white" padBottom={false}>
      <Div className="flex-1 flex-col px-6">
        <Div className="flex-row items-center gap-2.5 pt-5">
          <Logo variant="wordmark" width={74} />
          <AgentMark small />
        </Div>
        <P className="mt-9 font-display text-[28px] font-extrabold leading-[33px] tracking-[-0.6px] text-ink-900">{change ? 'Change password' : 'Set your password'}</P>
        <P className="mt-2.5 text-body-lg leading-[23px] text-ink-500">{change ? 'Enter your current password, then the new one.' : 'Replace the temporary password from KDC+ operations with one only you know.'}</P>

        {given ? null : <LoginField label={change ? 'Current password' : 'Temporary password'} icon={Lock} value={current} onChange={(v) => { setCurrent(v); setError(null); }} placeholder={change ? 'Your password now' : 'From KDC+ operations'} secret error={Boolean(error)} autoFocus={change} />}
        <LoginField label="New password" icon={Lock} value={next} onChange={(v) => { setNext(v); setError(null); }} placeholder={`At least ${MIN_PASSWORD} characters`} secret error={Boolean(error)} autoFocus={Boolean(given)} />
        <LoginField label="Confirm new password" icon={Lock} value={again} onChange={(v) => { setAgain(v); setError(null); }} placeholder="Type it again" secret error={Boolean(error)} onSubmit={submit} />
        {error && <P className="mt-2 text-caption text-critical-600" accessibilityLiveRegion="polite">{error}</P>}

        <Div className="mt-6">
          <Button onClick={submit} loading={busy}>
            {busy ? 'Saving...' : change ? 'Change password' : 'Save and continue'}
          </Button>
        </Div>
        <Div className="mt-3">
          {change ? <Button variant="text" onClick={() => nav.back()}>Cancel</Button> : <Button variant="text" onClick={signOut}>Sign out</Button>}
        </Div>
      </Div>
    </Screen>
  );
}

/* =============================================================== OTP */

const RESEND_SECONDS = 30;
/** How long until a new code can be asked for: the server's wait (live), else 30 seconds. */
function resendSeconds(data: unknown): number {
  const n = Number((data as { resendAfterSeconds?: unknown } | undefined)?.resendAfterSeconds);
  return Number.isInteger(n) && n > 0 && n <= 600 ? n : RESEND_SECONDS;
}

export function OtpScreen() {
  const nav = useNav();
  const params = useParams<'otp'>() ?? {};
  // Demo builds fall back to the demo agent; a live build never signs in to a number nobody typed.
  const mobile = params.mobile || (LIVE ? '' : AGENT_MOBILE);
  const { resendIn } = params;
  const configLength = useAppConfig((s) => s.otpLength);
  // The length the server said for this code wins over the general config.
  const otpLength = params.codeLength ?? configLength;
  useEffect(() => {
    if (!mobile) nav.resetTo('login');
  }, [mobile, nav]);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  // The last digit auto-submits and Verify submits too: one code goes once.
  const verifyingRef = useRef(false);
  const [left, setLeft] = useState(resendIn ?? RESEND_SECONDS);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  const verify = async (value = code) => {
    if (verifying || verifyingRef.current) return;
    if (value.length !== otpLength) return setError(`Enter the ${otpLength}-digit code from the SMS`);
    verifyingRef.current = true;
    setVerifying(true);
    const res = await Auth.verifyOtp(mobile, value).finally(() => {
      verifyingRef.current = false;
    });
    if (res.code === 0 && res.data?.token) {
      useSession.getState().setToken(res.data.token);
      rearmLogout();
      setVerifying(false);
      nav.resetTo('home');
    } else {
      setVerifying(false);
      // The server's reason: wrong code (attempts left), expired or locked code, inactive account, offline.
      setError(res.message || 'Incorrect code. Please try again.');
      // A wrong code is cleared so the next one can be typed straight in.
      setCode('');
    }
  };

  const resend = async () => {
    setResending(true);
    const res = await Auth.sendOtp(mobile);
    setResending(false);
    if (res.code === 0) {
      setLeft(resendSeconds(res.data));
      setCode('');
      setError(null);
      showToast('OTP sent again', 'success');
    } else showToast(res.message || 'Couldn’t resend the OTP', 'critical');
  };

  return (
    <Screen background="bg-white" padBottom={false}>
      <Div className="flex-1 flex-col px-6">
        <Div className="flex-row items-center gap-2.5 pt-5">
          <Logo variant="wordmark" width={74} />
          <AgentMark small />
        </Div>

        <P className="mt-9 font-display text-[30px] font-extrabold leading-[35px] tracking-[-0.7px] text-ink-900">Verify your number</P>
        <P className="mt-2.5 text-body-lg leading-[23px] text-ink-500">
          We’ve sent an SMS with an activation code to your phone{' '}
          <Span className="font-semibold text-ink-900">+91 {mobile.replace(/(\d{5})(\d{5})/, '$1 $2')}</Span>
        </P>

        <Div className="mt-8">
          <OtpInput
            length={otpLength}
            value={code}
            error={Boolean(error)}
            onChange={(v: string) => {
              const next = v.slice(0, otpLength);
              setCode(next);
              setError(null);
              if (next.length === otpLength) verify(next);
            }}
          />
          {error && <P className="mt-2 text-caption text-critical-600">{error}</P>}
        </Div>

        <Div className="mt-5 flex-row items-center justify-between">
          <Btn onPress={() => nav.back()} className="tap text-body-sm font-semibold text-ink-500">
            Change number
          </Btn>
          {left > 0 ? (
            <P className="text-body-sm text-ink-400">{`Resend in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</P>
          ) : (
            <Btn onPress={resending ? undefined : resend} className="tap text-body-sm font-semibold text-brand-600">
              {resending ? 'Sending…' : 'Resend'}
            </Btn>
          )}
        </Div>

        <Div className="mt-7">
          <Button onClick={() => verify()} loading={verifying}>
            Verify &amp; continue
          </Button>
        </Div>

        <Div className="mt-auto flex-row items-start gap-2.5 rounded-tile bg-caution-50 p-3.5" style={{ marginBottom: 16 + solidBarInset() }}>
          <ShieldCheck className="mt-[1px] h-[16px] w-[16px] shrink-0 text-caution-700" strokeWidth={2.2} />
          <P className="min-w-0 flex-1 text-body-sm leading-[19px] text-caution-700">
            KDC+ never asks for this code by phone. Don’t share it with customers or anyone else.
          </P>
        </Div>
      </Div>
    </Screen>
  );
}
