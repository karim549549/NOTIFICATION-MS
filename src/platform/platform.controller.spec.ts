import { Category } from '../contracts';
import { INestApplication, RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  PATH_METADATA,
  METHOD_METADATA,
} from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { AppZodValidationPipe } from '../common/pipes/app-zod-validation.pipe';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';

describe('PlatformController', () => {
  let app: INestApplication;
  const service: jest.Mocked<
    Pick<
      PlatformService,
      'list' | 'unreadCount' | 'markRead' | 'markAllRead' | 'remove'
    >
  > = {
    list: jest.fn(),
    unreadCount: jest.fn(),
    markRead: jest.fn(),
    markAllRead: jest.fn(),
    remove: jest.fn(),
  };
  const userId = '11111111-1111-4111-8111-111111111111';
  const companyId = '22222222-2222-4222-8222-222222222222';
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PlatformController],
      providers: [
        { provide: PlatformService, useValue: service },
        {
          provide: ConfigService,
          useValue: new ConfigService({ apiKey: 'unit-key' }),
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new AppZodValidationPipe());
    await app.init();
  });
  beforeEach(() => jest.resetAllMocks());
  afterAll(async () => app.close());
  it('declares the inbox route, shared-key guard and public JWT exemption', () => {
    expect(Reflect.getMetadata(PATH_METADATA, PlatformController)).toBe(
      'notifications',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, PlatformController)).toEqual([
      ApiKeyGuard,
    ]);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PlatformController)).toBe(true);
  });
  it.each([
    ['list', '', RequestMethod.GET],
    ['unreadCount', 'unread-count', RequestMethod.GET],
    ['markRead', 'mark-read', RequestMethod.PATCH],
    ['markAllRead', 'mark-all-read', RequestMethod.PATCH],
    ['remove', '/', RequestMethod.DELETE],
  ] as const)('declares %s route metadata', (method, path, verb) => {
    const handler = PlatformController.prototype[method];
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path || '/');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(verb);
  });
  it.each([
    {},
    {
      page: '2',
      limit: '50',
      group: Category.Events,
      isRead: 'false',
      companyId,
    },
  ])('validates and forwards list query %j', async (filters) => {
    const result = {
      items: [],
      total: 0,
      page: 1,
      limit: 21,
      totalPages: 0,
      hasNext: false,
      hasPrev: false,
    };
    service.list.mockResolvedValue(result);
    const response = await request(app.getHttpServer())
      .get('/notifications')
      .set('x-api-key', 'unit-key')
      .query({ userId, ...filters })
      .expect(200);
    expect(response.body).toEqual(result);
    expect(service.list).toHaveBeenCalledWith(userId, {
      page: filters.page ? 2 : 1,
      limit: filters.limit ? 50 : 21,
      category: filters.group,
      isRead: filters.isRead ? false : undefined,
      companyId: filters.companyId,
    });
  });
  it.each([undefined, Category.Events])(
    'forwards unread group %s',
    async (group) => {
      const result = { totalCount: 3, groupCounts: { events: 3 } };
      service.unreadCount.mockResolvedValue(result);
      const response = await request(app.getHttpServer())
        .get('/notifications/unread-count')
        .set('x-api-key', 'unit-key')
        .query({ userId, ...(group ? { group } : {}) })
        .expect(200);
      expect(response.body).toEqual(result);
      expect(service.unreadCount).toHaveBeenCalledWith(userId, group);
    },
  );
  it.each(['mark-read', 'mark-all-read'] as const)(
    'forwards %s',
    async (route) => {
      const result = { message: 'Updated', count: 2 };
      service.markRead.mockResolvedValue(result);
      service.markAllRead.mockResolvedValue(result);
      const response = await request(app.getHttpServer())
        .patch('/notifications/' + route)
        .set('x-api-key', 'unit-key')
        .query({ userId, companyId })
        .send({ ids: [companyId] })
        .expect(200);
      expect(response.body).toEqual(result);
      if (route === 'mark-read')
        expect(service.markRead).toHaveBeenCalledWith(userId, [companyId]);
      else expect(service.markAllRead).toHaveBeenCalledWith(userId);
    },
  );
  it('forwards deletion ids and returns the result', async () => {
    service.remove.mockResolvedValue({ message: 'Deleted' });
    const response = await request(app.getHttpServer())
      .delete('/notifications')
      .set('x-api-key', 'unit-key')
      .query({ userId })
      .send({ ids: [companyId] })
      .expect(200);
    expect(response.body).toEqual({ message: 'Deleted' });
    expect(service.remove).toHaveBeenCalledWith(userId, [companyId]);
  });
  it.each([undefined, 'wrong'])(
    'rejects missing or invalid key %s before calling the service',
    async (key) => {
      const call = request(app.getHttpServer())
        .get('/notifications')
        .query({ userId });
      if (key) call.set('x-api-key', key);
      await call.expect(401);
      expect(service.list).not.toHaveBeenCalled();
    },
  );
  it.each([
    { userId: 'bad' },
    { userId, page: '0' },
    { userId, isRead: 'yes' },
  ])('rejects invalid list query %j', async (query) => {
    await request(app.getHttpServer())
      .get('/notifications')
      .set('x-api-key', 'unit-key')
      .query(query)
      .expect(400);
    expect(service.list).not.toHaveBeenCalled();
  });
  it.each(['mark-read', 'delete'])(
    'rejects malformed ids for %s',
    async (route) => {
      const call =
        route === 'delete'
          ? request(app.getHttpServer()).delete('/notifications')
          : request(app.getHttpServer()).patch('/notifications/mark-read');
      await call
        .set('x-api-key', 'unit-key')
        .query({ userId })
        .send({ ids: ['bad'] })
        .expect(400);
      expect(service.markRead).not.toHaveBeenCalled();
      expect(service.remove).not.toHaveBeenCalled();
    },
  );

  it.each([
    'list',
    'unreadCount',
    'markRead',
    'markAllRead',
    'remove',
  ] as const)('propagates %s rejection', async (method) => {
    const error = new Error('service failed');
    service[method].mockRejectedValue(error);
    const controller = app.get(PlatformController);
    const calls = {
      list: () => controller.list({ userId, page: 1, limit: 21 }),
      unreadCount: () => controller.unreadCount({ userId }),
      markRead: () => controller.markRead({ userId }, { ids: [companyId] }),
      markAllRead: () => controller.markAllRead({ userId }),
      remove: () => controller.remove({ userId }, { ids: [companyId] }),
    };
    await expect(calls[method]()).rejects.toBe(error);
  });
});
