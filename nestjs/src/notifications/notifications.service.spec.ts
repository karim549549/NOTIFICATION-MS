import { Audience } from '../contracts';
import type { Transaction } from '../database/database.types';
import { NotificationsService } from './notifications.service';
import { NotificationRequestQueryHandler } from './handlers/notification-request-query.handler';

describe('NotificationsService', () => {
  const query: jest.Mocked<
    Pick<NotificationRequestQueryHandler, 'insertIfAbsent'>
  > = { insertIfAbsent: jest.fn() };
  const service = new NotificationsService(
    query as unknown as NotificationRequestQueryHandler,
  );
  const manager = {} as Transaction;
  const input = {
    messageId: 'message',
    audience: Audience.Merchant,
    key: 'order_confirmed' as const,
    data: {
      orderNumber: 'A-100',
      total: '10.00',
      link: 'https://example.com',
    },
    attachments: null,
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
