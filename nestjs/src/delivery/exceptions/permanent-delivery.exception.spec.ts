import { PermanentDeliveryException } from './permanent-delivery.exception';

describe('PermanentDeliveryException', () => {
  it.each(['reason', ''])(
    'preserves the failure message %j and exception identity',
    (message) => {
      const error = new PermanentDeliveryException(message);
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(PermanentDeliveryException);
      expect(error.name).toBe('PermanentDeliveryException');
      expect(error.message).toBe(message);
    },
  );
});
