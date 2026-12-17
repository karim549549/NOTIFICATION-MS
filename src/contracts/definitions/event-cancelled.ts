import { defineNotification, shape } from '../define';
import { Audience, Category, EmailLocale, EntityKind } from '../enums';

type Bilingual = { en: string; ar: string };

export type EventCancelledEmailData = {
  eventTitle: Bilingual;
  eventLocation: Bilingual;
  startDate: string;
  link: string;
};

const templates = {
  [EmailLocale.En]: 'd-event-cancelled-en',
  [EmailLocale.Ar]: 'd-event-cancelled-ar',
};

export const eventCancelled = defineNotification({
  key: 'event_cancelled',
  category: Category.Events,
  settings: { priority: 600 },
  audiences: {
    [Audience.JobSeeker]: {
      preference: { optional: ['inApp', 'email'] },
      inApp: { entities: [EntityKind.Event] },
      email: { templates, data: shape<EventCancelledEmailData>() },
    },
    [Audience.Company]: {
      preference: { optional: ['inApp', 'email'] },
      inApp: { entities: [EntityKind.Event, EntityKind.Company] },
      email: {
        templates,
        data: shape<EventCancelledEmailData>(),
        personalization: shape<{ companyName: Bilingual }>(),
      },
    },
    [Audience.Admin]: {
      preference: { optional: ['inApp', 'email'] },
      inApp: { entities: [EntityKind.Event] },
      email: { templates, data: shape<EventCancelledEmailData>() },
    },
  },
});
