export class InvalidEnvelopeException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEnvelopeException';
  }
}
