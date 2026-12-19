import { NestFactory } from '@nestjs/core';

describe('AppModule', () => {
  const variables = {
    PG_HOST: 'localhost',
    PG_USER: 'test',
    PG_PASSWORD: 'test',
    PG_DB: 'test',
    RABBITMQ_URI: 'amqp://localhost',
  };

  beforeAll(() => Object.assign(process.env, variables));

  it('wires every module', async () => {
    const { AppModule } =
      jest.requireActual<typeof import('./app.module')>('./app.module');
    const app = await NestFactory.create(AppModule, {
      preview: true,
      abortOnError: false,
      logger: false,
    });
    await expect(app.close()).resolves.toBeUndefined();
  });
});
