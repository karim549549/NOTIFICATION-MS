import {
  ChannelNotTogglableException,
  MandatoryNotificationException,
  NotificationNotAvailableException,
} from './preference-exceptions';
describe('Preference exceptions', () => {
  it.each([
    [
      new NotificationNotAvailableException('Notification missing'),
      404,
      'Notification missing is not available',
    ],
    [
      new MandatoryNotificationException('event_cancelled'),
      400,
      'Notification event_cancelled is mandatory and cannot be switched',
    ],
    [
      new ChannelNotTogglableException('event_cancelled', 'email'),
      400,
      'Notification event_cancelled cannot be switched on email',
    ],
  ] as const)(
    'preserves exception status, message and error code',
    (exception, status, message) => {
      expect(exception.getStatus()).toBe(status);
      expect(exception.message).toBe(message);
      expect(exception.getErrorCode()).toBe(exception.constructor.name);
    },
  );
});
