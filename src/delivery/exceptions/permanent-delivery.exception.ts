export class PermanentDeliveryException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentDeliveryException';
  }
}
