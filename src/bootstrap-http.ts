import { ValidationPipe } from '@nestjs/common';
import type { Type } from '@nestjs/common/interfaces';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Response } from 'express';
import { correlationIdMiddleware } from './common/http/correlation-id.middleware';
import type { RawBodyRequest } from './modules/ingestion/security/webhook-signature.guard';

export async function bootstrapHttp(module: Type<unknown>) {
    const app = await NestFactory.create(module, { rawBody: true });
    app.enableShutdownHooks();
    app.setGlobalPrefix('api');
    app.enableCors();
    app.use(correlationIdMiddleware);
    app.use((request: RawBodyRequest, _response: Response, next: NextFunction) => {
        if (!request.rawBody && request.body) {
            request.rawBody = Buffer.from(JSON.stringify(request.body));
        }

        next();
    });
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true,
            forbidNonWhitelisted: true,
            transform: true,
        }),
    );

    const config = new DocumentBuilder()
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

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, document);

    await app.listen(process.env.PORT ?? 3000);
}
