/**
 * What a mobile-number field keeps from what was typed or pasted: digits only, an Indian
 * number's +91 (12 digits) or leading 0 (11 digits) dropped, then 10 at most, so an 11th
 * digit typed after a full number is refused (also when the number itself starts with 91).
 * "+91 98490 42187", "098490 42187" and "98490-42187" all give "9849042187".
 */
export function mobileInput(text: string): string {
  return withoutPrefix(text.replace(/\D/g, '')).slice(0, 10);
}

/** Digits less an Indian number's +91 or trunk 0. */
function withoutPrefix(d: string): string {
  if (d.length === 12 && d.startsWith('91')) return d.slice(2);
  if (d.length === 11 && d.startsWith('0')) return d.slice(1);
  return d;
}

/** Room for a pasted "+91 98490 42187" in a mobile field: mobileInput keeps the 10 digits. */
export const MOBILE_FIELD_MAX = 16;

/**
 * What is wrong with a mobile number, in the words the forms show, or null when it is a valid
 * Indian mobile (10 digits starting with 6, 7, 8 or 9).
 */
export function mobileProblem(value: string): string | null {
  const d = withoutPrefix(value.replace(/\D/g, ''));
  if (!d) return 'Enter your 10-digit mobile number';
  if (d.length > 10) return 'Enter only 10 digits';
  if (!/^[6-9]/.test(d)) return 'Indian mobile numbers start with 6, 7, 8 or 9';
  if (d.length < 10) return `Enter all 10 digits — ${d.length} entered`;
  return null;
}
