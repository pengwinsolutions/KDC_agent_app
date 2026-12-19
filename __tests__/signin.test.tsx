/** Sign-in: the mobile field helpers, the agent ID + password login and the OTP screen's messages (demo backend). */
import React from 'react';
import { TextInput } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { LoginScreen, OtpScreen } from '../src/screens/auth';
import { OtpInput } from '../src/components/ui/Inputs';
import { Button } from '../src/components/ui/Button';
import { Auth } from '../src/api/endpoints';
import { mobileInput, mobileProblem } from '../src/utils/mobileInput';
import { useSession } from '../src/store/session';
import { DEMO_PASSWORD } from '../src/mock-data/seed';

jest.setTimeout(20000);

describe('mobile number field', () => {
  it('keeps 10 digits: an 11th is refused, also for a number starting with 91', () => {
    expect(mobileInput('98490421871')).toBe('9849042187');
    expect(mobileInput('91234567895')).toBe('9123456789');
    expect(mobileInput('9123456789')).toBe('9123456789');
  });

  it('a pasted number loses its +91 or 0 and its spaces', () => {
    expect(mobileInput('+91 98490 42187')).toBe('9849042187');
    expect(mobileInput('098490 42187')).toBe('9849042187');
    expect(mobileInput('98490-42187')).toBe('9849042187');
  });

  it('says what is wrong', () => {
    expect(mobileProblem('')).toBe('Enter your 10-digit mobile number');
    expect(mobileProblem('5849042187')).toBe('Indian mobile numbers start with 6, 7, 8 or 9');
    expect(mobileProblem('98490')).toBe('Enter all 10 digits — 5 entered');
    expect(mobileProblem('+91 98490 42187')).toBeNull();
  });
});

const Stack = createNativeStackNavigator();
const Blank = () => null;

async function mount(name: 'login' | 'otp', params?: object) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name={name} component={name === 'login' ? LoginScreen : OtpScreen} initialParams={params} />
          <Stack.Screen name="otp-next" component={Blank} />
          <Stack.Screen name="home" component={Blank} />
        </Stack.Navigator>
      </NavigationContainer>,
    );
  });
  return tree;
}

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
  return out.join(' ').replace(/\s+/g, ' ');
}

const field = (tree: ReactTestRenderer.ReactTestRenderer, label: string) => tree.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onChangeText === 'function')[0];
const press = async (tree: ReactTestRenderer.ReactTestRenderer, text: string) => {
  const [button] = tree.root.findAll((n) => n.type === Button && n.props.children === text);
  await act(async () => {
    button.props.onClick();
    await new Promise<void>((r) => setTimeout(r, 800));
  });
};

describe('login screen (mobile number and password)', () => {
  it('asks for both, shows the server’s words for a wrong password and clears it', async () => {
    useSession.setState({ token: null });
    const tree = await mount('login');
    await press(tree, 'Sign in');
    expect(texts(tree)).toContain('Enter your 10-digit mobile number');
    await act(async () => field(tree, 'Mobile number').props.onChangeText('+91 98765 43210'));
    expect(field(tree, 'Mobile number').props.value).toBe('9876543210');
    await press(tree, 'Sign in');
    expect(texts(tree)).toContain('Enter your password');
    expect(tree.root.findAll((n) => n.props.accessibilityLabel === 'Password' && n.props.secureTextEntry === true).length).toBeGreaterThan(0);
    await act(async () => field(tree, 'Password').props.onChangeText('wrong-one'));
    await press(tree, 'Sign in');
    expect(texts(tree)).toContain('Invalid mobile number or password');
    expect(field(tree, 'Password').props.value).toBe('');
    expect(useSession.getState().token).toBeNull();
    act(() => tree.unmount());
  });

  it('takes exactly 10 digits: fewer never reach the server, an 11th is not entered', async () => {
    useSession.setState({ token: null });
    const login = jest.spyOn(Auth, 'login');
    const tree = await mount('login');
    await act(async () => field(tree, 'Password').props.onChangeText(DEMO_PASSWORD));
    await act(async () => field(tree, 'Mobile number').props.onChangeText('987654321'));
    await press(tree, 'Sign in');
    expect(texts(tree)).toContain('Enter all 10 digits — 9 entered');
    expect(login).not.toHaveBeenCalled();
    // Typed on the phone's own text box: what it shows must drop the 11th digit too, not only the form's value.
    const box = () => tree.root.findAllByType(TextInput).filter((n) => n.props.accessibilityLabel === 'Mobile number')[0];
    await act(async () => box().props.onChangeText('9876543210'));
    await act(async () => box().props.onChangeText('98765432109'));
    expect(box().props.value).toBe('9876543210');
    login.mockRestore();
    act(() => tree.unmount());
  });

  it('signs in with the mobile number and the right password', async () => {
    useSession.setState({ token: null });
    const tree = await mount('login');
    await act(async () => field(tree, 'Mobile number').props.onChangeText('9876543210'));
    await act(async () => field(tree, 'Password').props.onChangeText(DEMO_PASSWORD));
    await press(tree, 'Sign in');
    expect(useSession.getState().token).toMatch(/^kdc-agent-/);
    act(() => tree.unmount());
  });

  it('“Forgot password?” asks operations for a new one (agents can’t change it themselves)', async () => {
    useSession.setState({ token: null });
    const tree = await mount('login');
    const forgot = async () => {
      const [b] = tree.root.findAll((n) => typeof n.props.onPress === 'function' && n.findAll((c) => c.props.children === 'Forgot password?').length > 0);
      await act(async () => {
        b.props.onPress();
        await new Promise<void>((r) => setTimeout(r, 800));
      });
    };
    await forgot();
    expect(texts(tree)).toContain('Enter your mobile number above');
    await act(async () => field(tree, 'Mobile number').props.onChangeText('9876543210'));
    await forgot();
    expect(texts(tree)).toContain('Request sent');
    expect(useSession.getState().token).toBeNull();
    act(() => tree.unmount());
  });
});

describe('OTP screen', () => {
  it('waits the server’s time before Resend; a wrong code shows the server’s words and clears the boxes', async () => {
    useSession.setState({ token: null });
    const tree = await mount('otp', { mobile: '9876543210', resendIn: 75 });
    expect(texts(tree)).toContain('Resend in 1:15');
    const input = () => tree.root.findByType(OtpInput);
    await act(async () => {
      input().props.onChange('0000');
      await new Promise<void>((r) => setTimeout(r, 800));
    });
    expect(texts(tree)).toContain('Invalid Otp.');
    expect(input().props.value).toBe('');
    expect(useSession.getState().token).toBeNull();
    act(() => tree.unmount());
  });
});
