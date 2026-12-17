import { InvalidEnvelopeException } from './invalid-envelope.exception';
describe('InvalidEnvelopeException', () => {
  it('preserves the reason and identifies the failure class', () => {
    const error = new InvalidEnvelopeException('Unknown key: missing');
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Unknown key: missing');
    expect(error.name).toBe('InvalidEnvelopeException');
  });
});
