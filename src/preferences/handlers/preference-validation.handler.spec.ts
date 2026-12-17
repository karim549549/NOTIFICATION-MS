import {
  Audience,
  Category,
  NotificationDefinition,
  PreferenceChannel,
  eventCancelled,
} from '../../contracts';
import { PreferenceValidationHandler } from './preference-validation.handler';
import {
  ChannelNotTogglableException,
  MandatoryNotificationException,
  NotificationNotAvailableException,
} from '../exceptions/preference-exceptions';
describe('PreferenceValidationHandler', () => {
  const validation = new PreferenceValidationHandler();
  it.each([
    ['missing', undefined, Category.Events, NotificationNotAvailableException],
    [
      'undeclared',
      { ...eventCancelled, audiences: {} },
      Category.Events,
      NotificationNotAvailableException,
    ],
    [
      'wrong category',
      eventCancelled,
      'missing' as Category,
      NotificationNotAvailableException,
    ],
    [
      'mandatory',
      {
        ...eventCancelled,
        audiences: {
          [Audience.Admin]: {
            inApp: { entities: [] },
            preference: 'mandatory',
          },
        },
      },
      Category.Events,
      MandatoryNotificationException,
    ],
    [
      'unsupported channel',
      {
        ...eventCancelled,
        audiences: {
          [Audience.Admin]: {
            inApp: { entities: [] },
            preference: { optional: [PreferenceChannel.InApp] },
          },
        },
      },
      Category.Events,
      ChannelNotTogglableException,
    ],
  ] as const)(
    'rejects %s channel toggle with its HTTP exception',
    (_name, definition, category, exception) => {
      expect(() =>
        validation.validateChannelToggle(
          Audience.Admin,
          category,
          definition as NotificationDefinition | undefined,
          'event_cancelled',
          PreferenceChannel.Email,
        ),
      ).toThrow(exception);
    },
  );
  it('allows available category and channel switches', () => {
    expect(
      validation.validateCategoryToggle(Audience.Admin, Category.Events),
    ).toBeUndefined();
    expect(
      validation.validateChannelToggle(
        Audience.Admin,
        Category.Events,
        eventCancelled,
        'event_cancelled',
        PreferenceChannel.Email,
      ),
    ).toBeUndefined();
  });
  it('rejects unavailable categories', () => {
    expect(() =>
      validation.validateCategoryToggle(Audience.Admin, 'missing' as Category),
    ).toThrow(NotificationNotAvailableException);
  });
});
