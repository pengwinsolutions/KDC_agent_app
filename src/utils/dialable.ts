/** A phone number as the dialer gets it: digits and a leading +, nothing a server value could smuggle into the tel: URL. */
export const dialable = (phone: string): string => {
  const d = String(phone ?? '').replace(/[^\d+]/g, '');
  return d.startsWith('+') ? `+${d.slice(1).replace(/\+/g, '')}` : d.replace(/\+/g, '');
};
