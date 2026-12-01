import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { runMigrations } from './db/migrate.js';

async function bootstrap() {
  if (process.env.RUN_MIGRATIONS === 'true') {
    await runMigrations(process.env.DATABASE_URL!);
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Caddy on the same host forwards requests; trust it so rate limits see the real client IP.
  app.set('trust proxy', 'loopback');
  app.enableCors({
    origin: true,
    allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: ['Retry-After'],
  });
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3001);
}
await bootstrap();
