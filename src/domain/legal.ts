/**
 * The official KDC+ legal pages. The website is the single source of truth: the app opens these pages
 * rather than keeping its own copy, so what users agree to is always the current published version.
 */
import { Linking } from 'react-native';
import { showToast } from '../store/toast';

export const LEGAL_URLS = {
  terms: 'https://kdcplus.com/terms',
  privacy: 'https://kdcplus.com/privacy-policy',
  refund: 'https://kdcplus.com/refund-policy',
} as const

export type LegalDoc = keyof typeof LEGAL_URLS

export const LEGAL_TITLES: Record<LegalDoc, string> = {
  terms: 'Terms & Conditions',
  privacy: 'Privacy Policy',
  refund: 'Cancellation & Refund Policy',
}

/** Opens the page in the phone's browser; if that fails, says where to find it. */
export function openLegal(doc: LegalDoc): void {
  Linking.openURL(LEGAL_URLS[doc]).catch(() => showToast(`Couldn’t open the ${LEGAL_TITLES[doc]}`, 'critical', LEGAL_URLS[doc].replace('https://', '')));
}
