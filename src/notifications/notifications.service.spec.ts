import { Audience } from '../contracts';
import { EntityManager } from 'typeorm';
import { NotificationsService } from './notifications.service';
import { NotificationRequestQueryHandler } from './handlers/notification-request-query.handler';

describe('NotificationsService', () => {
  const query: jest.Mocked<
    Pick<NotificationRequestQueryHandler, 'insertIfAbsent'>
  > = { insertIfAbsent: jest.fn() };
  const service = new NotificationsService(
    query as unknown as NotificationRequestQueryHandler,
  );
  const manager = {} as EntityManager;
  const input = {
    messageId: 'message',
    audience: Audience.Company,
    key: 'event_cancelled' as const,
    emailData: {
      eventTitle: { en: 'Event', ar: 'Event' },
      eventLocation: { en: 'Here', ar: 'Here' },
      startDate: '2026-12-13T10:00:00Z',
      link: 'https://example.com',
    },
    emailAttachments: null,
    priority: 600,
    occurredAt: new Date('2026-01-01Z'),
  };
  it.each(['request-id', null])(
    'returns insertion result %s unchanged',
    async (result) => {
      query.insertIfAbsent.mockResolvedValue(result);
      expect(await service.createRequest(manager, input)).toBe(result);
      expect(query.insertIfAbsent).toHaveBeenLastCalledWith(manager, input);
    },
  );
  it('propagates insertion failure to the owning transaction', async () => {
    const error = new Error('insert failed');
    query.insertIfAbsent.mockRejectedValue(error);
    await expect(service.createRequest(manager, input)).rejects.toBe(error);
  });
});
