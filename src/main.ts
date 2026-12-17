import './instrument';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { SentryLogger } from './common/observability/sentry-logger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: new SentryLogger(),
  });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
  const config = app.get(ConfigService);

  app.enableCors({
    origin: config.getOrThrow<string[]>('corsAllowedOrigins'),
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });

  if (config.getOrThrow<boolean>('swaggerEnabled')) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Notification service')
        .setDescription('Notification inbox and preferences API.')
        .setVersion('1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('api-doc', app, cleanupOpenApiDoc(document));
  }

  await app.listen(config.getOrThrow<number>('port'));
}
void bootstrap();
