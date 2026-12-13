import { ValidationPipe } from '@nestjs/common';
import type { Type } from '@nestjs/common/interfaces';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ApiExceptionFilter } from './common/http/api-exception.filter';
import { correlationIdMiddleware } from './common/http/correlation-id.middleware';
import { createHttpMetricsMiddleware } from './common/http/http-metrics.middleware';
import { StructuredLogger } from './common/logger/structured.logger';
import { AppConfigService } from './config/app-config.service';
import { HookRouteMetricsService } from './modules/telemetry/hookroute-metrics.service';

export async function bootstrapHttp(module: Type<unknown>) {
    const app = await NestFactory.create<NestExpressApplication>(module, {
        rawBody: true,
        bodyParser: false,
        bufferLogs: true,
    });

    const logger = app.get(StructuredLogger);
    const metrics = app.get(HookRouteMetricsService);
    const config = app.get(AppConfigService);

    app.useLogger(logger);
    app.flushLogs();
    app.disable('x-powered-by');
    app.useBodyParser('json', { limit: '1mb' });
    app.useBodyParser('urlencoded', { extended: true, limit: '1mb' });
    app.enableShutdownHooks();
    app.setGlobalPrefix('api');
    app.enableCors();
    app.use(correlationIdMiddleware);
    app.use(createHttpMetricsMiddleware(metrics));
    app.useGlobalFilters(new ApiExceptionFilter(logger));
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true,
            forbidNonWhitelisted: true,
            transform: true,
        }),
    );

    const swaggerConfig = new DocumentBuilder()
        .setTitle('HookRoute Backend')
        .setDescription('API para ingestão, fila e processamento de eventos webhooks com NestJS e BullMQ.')
        .setVersion('1.0')
        .addApiKey(
            { type: 'apiKey', name: 'x-admin-api-key', in: 'header', description: 'Administrative API key.' },
            'admin-api-key',
        )
        .addTag('ingestion', 'Recepção e publicação de eventos em fila')
        .addTag('events', 'Inspeção de eventos e falhas')
        .addTag('observability', 'Health checks e métricas operacionais')
        .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);

    await app.listen(config.port);
    logger.info('HTTP API listening', {
        code_function: 'bootstrapHttp',
        port: config.port,
    });
}
