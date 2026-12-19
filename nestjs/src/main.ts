import './instrument';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { SentryLogger } from './common/observability/sentry-logger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: new SentryLogger(),
  });
  app.enableShutdownHooks();
  const config = app.get(ConfigService);

  await app.listen(config.getOrThrow<number>('port'));
}
void bootstrap();
