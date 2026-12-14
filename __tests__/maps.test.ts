import { mapsUrls } from '../src/components/agent';

describe('mapsUrls', () => {
  it('routes to the pin when the address has one', () => {
    expect(mapsUrls({ lat: 17.4691, lng: '78.3637', address: 'x' })?.web).toBe('https://www.google.com/maps/dir/?api=1&destination=17.4691%2C78.3637&travelmode=driving');
  });
  it('routes to the address text when there is no pin', () => {
    expect(mapsUrls({ lat: null, lng: null, address: 'Flat 4, Kondapur' })?.app).toBe('comgooglemaps://?daddr=Flat%204%2C%20Kondapur&directionsmode=driving');
  });
  it('gives nothing without a pin or address', () => {
    expect(mapsUrls({ address: ' ' })).toBeNull();
  });
});
