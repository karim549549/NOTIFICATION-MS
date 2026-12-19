import { TerminusModule } from '@nestjs/terminus';
import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { HealthService } from './health.service';

describe('HealthService', () => {
  it.each([
    [true, 'up'],
    [false, 'down'],
  ])('reports whether the database answers (%s)', async (available, state) => {
    const execute = available
      ? jest.fn().mockResolvedValue({})
      : jest.fn().mockRejectedValue(new Error('offline'));
    const app = await Test.createTestingModule({
      imports: [TerminusModule.forRoot({ logger: false })],
      providers: [
        HealthService,
        { provide: getDrizzleToken(), useValue: { execute } },
      ],
    }).compile();

    const result = await app
      .get(HealthService)
      .ready()
      .catch((error: { response: unknown }) => error.response);

    expect(result).toMatchObject({ details: { database: { status: state } } });
    await app.close();
  });
});
