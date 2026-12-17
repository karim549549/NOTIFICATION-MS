import { BatchRejectedException } from './batch-rejected.exception';
import { PermanentDeliveryException } from './permanent-delivery.exception';

describe('BatchRejectedException', () => {
  it.each(['reason', ''])(
    'preserves the failure message %j and exception identity',
    (message) => {
      const error = new BatchRejectedException(message);
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(BatchRejectedException);
      expect(error).toBeInstanceOf(PermanentDeliveryException);
      expect(error.name).toBe('BatchRejectedException');
      expect(error.message).toBe(message);
    },
  );
});
