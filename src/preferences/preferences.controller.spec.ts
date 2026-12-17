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
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';

describe('PreferencesController', () => {
  let app: INestApplication;
  const service: jest.Mocked<
    Pick<PreferencesService, 'getSettings' | 'updateGroup' | 'updateSetting'>
  > = {
    getSettings: jest.fn(),
    updateGroup: jest.fn(),
    updateSetting: jest.fn(),
  };
  const userId = '11111111-1111-4111-8111-111111111111';
  const companyId = '22222222-2222-4222-8222-222222222222';
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PreferencesController],
      providers: [
        { provide: PreferencesService, useValue: service },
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
  it('declares the settings route, API-key guard and public JWT exemption', () => {
    expect(Reflect.getMetadata(PATH_METADATA, PreferencesController)).toBe(
      'notification-settings',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, PreferencesController)).toEqual(
      [ApiKeyGuard],
    );
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PreferencesController)).toBe(
      true,
    );
  });
  it.each([
    ['getSettings', ':userId', RequestMethod.GET],
    ['updateGroup', 'group/:group', RequestMethod.PATCH],
    ['updateSetting', ':group/:type', RequestMethod.PATCH],
  ] as const)('declares %s metadata', (method, path, verb) => {
    const handler = PreferencesController.prototype[method];
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(verb);
  });
  it.each([undefined, companyId])(
    'forwards settings scope with company %s',
    async (company) => {
      const result = { success: true, data: [], totalGroups: 0, userId };
      service.getSettings.mockResolvedValue(result);
      const response = await request(app.getHttpServer())
        .get('/notification-settings/' + userId)
        .set('x-api-key', 'unit-key')
        .query({
          portal: 'company',
          ...(company ? { companyId: company } : {}),
        })
        .expect(200);
      expect(response.body).toEqual(result);
      expect(service.getSettings).toHaveBeenCalledWith(
        userId,
        company,
        'company',
      );
    },
  );
  it.each([true, false])('forwards group enabled=%s', async (enabled) => {
    const result = {
      message: 'Group updated',
      updatedAt: '2026-12-13T10:00:00.000Z',
    };
    service.updateGroup.mockResolvedValue(result);
    const response = await request(app.getHttpServer())
      .patch('/notification-settings/group/events')
      .set('x-api-key', 'unit-key')
      .query({ userId, portal: 'company', companyId })
      .send({ enabled })
      .expect(200);
    expect(response.body).toEqual(result);
    expect(service.updateGroup).toHaveBeenCalledWith(
      userId,
      companyId,
      'company',
      Category.Events,
      enabled,
    );
  });
  it.each([
    { emailEnabled: false },
    { platformEnabled: true },
    { emailEnabled: true, platformEnabled: false },
    {},
  ])('forwards provided channel switches %j', async (changes) => {
    service.updateSetting.mockResolvedValue({ message: 'Updated' });
    const response = await request(app.getHttpServer())
      .patch('/notification-settings/events/event_cancelled')
      .set('x-api-key', 'unit-key')
      .query({ userId, portal: 'jobseeker' })
      .send(changes)
      .expect(200);
    expect(response.body).toEqual({ message: 'Updated' });
    expect(service.updateSetting).toHaveBeenCalledWith(
      userId,
      undefined,
      'jobseeker',
      Category.Events,
      'event_cancelled',
      changes,
    );
  });
  it.each([undefined, 'wrong'])('rejects key %s', async (key) => {
    const call = request(app.getHttpServer())
      .get('/notification-settings/' + userId)
      .query({ portal: 'admin' });
    if (key) call.set('x-api-key', key);
    await call.expect(401);
    expect(service.getSettings).not.toHaveBeenCalled();
  });
  it.each([
    ['bad', 'admin'],
    [userId, 'invalid'],
    [userId, undefined],
  ])('rejects invalid path or portal %s/%s', async (id, portal) => {
    await request(app.getHttpServer())
      .get('/notification-settings/' + id)
      .set('x-api-key', 'unit-key')
      .query(portal ? { portal } : {})
      .expect(400);
    expect(service.getSettings).not.toHaveBeenCalled();
  });
  it.each([
    ['group/events', { enabled: 'false' }],
    ['unknown/event_cancelled', { emailEnabled: false }],
    ['events/event_cancelled', { platformEnabled: 'true' }],
  ] as const)('rejects invalid update %s %j', async (path, body) => {
    await request(app.getHttpServer())
      .patch('/notification-settings/' + path)
      .set('x-api-key', 'unit-key')
      .query({ userId, portal: 'admin' })
      .send(body)
      .expect(400);
    expect(service.updateGroup).not.toHaveBeenCalled();
    expect(service.updateSetting).not.toHaveBeenCalled();
  });

  it.each(['getSettings', 'updateGroup', 'updateSetting'] as const)(
    'propagates %s rejection',
    async (method) => {
      const error = new Error('service failed');
      service[method].mockRejectedValue(error);
      const controller = app.get(PreferencesController);
      const calls = {
        getSettings: () =>
          controller.getSettings({ userId }, { portal: 'admin' }),
        updateGroup: () =>
          controller.updateGroup(
            { group: Category.Events },
            { userId, portal: 'admin' },
            { enabled: false },
          ),
        updateSetting: () =>
          controller.updateSetting(
            { group: Category.Events, type: 'event_cancelled' },
            { userId, portal: 'admin' },
            { emailEnabled: false },
          ),
      };
      await expect(calls[method]()).rejects.toBe(error);
    },
  );
});
