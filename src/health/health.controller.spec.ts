import { Test } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { ServiceUnavailableException } from '@nestjs/common';
describe('HealthController', () => {
  const service: jest.Mocked<Pick<HealthService, 'ready'>> = {
    ready: jest.fn(),
  };
  let controller: HealthController;
  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: HealthService, useValue: service }],
    }).compile();
    controller = module.get(HealthController);
  });
  it('declares public GET health routes and documented readiness failures', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, HealthController)).toBe(true);
    expect(Reflect.getMetadata('path', HealthController)).toBe('health');
    for (const [method, path] of [
      [controller.live, '/'],
      [controller.ready, 'ready'],
    ] as const) {
      expect(Reflect.getMetadata('path', method)).toBe(path);
      expect(Reflect.getMetadata('method', method)).toBe(0);
    }
    expect(
      Object.keys(Reflect.getMetadata('swagger/apiResponse', controller.ready)),
    ).toEqual(['200', '503']);
  });
  it('returns liveness without checking dependencies', () => {
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(service.ready).not.toHaveBeenCalled();
  });
  it('forwards readiness result unchanged', async () => {
    const result = { status: 'ok' as const, info: {}, error: {}, details: {} };
    service.ready.mockResolvedValue(result);
    await expect(controller.ready()).resolves.toBe(result);
    expect(service.ready).toHaveBeenCalledWith();
  });
  it('preserves readiness failure', async () => {
    const error = new ServiceUnavailableException('down');
    service.ready.mockRejectedValue(error);
    await expect(controller.ready()).rejects.toBe(error);
  });
});
