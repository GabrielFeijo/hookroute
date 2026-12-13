import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { bootstrapHttp } from './bootstrap-http';
import { ApiExceptionFilter } from './common/http/api-exception.filter';
import { correlationIdMiddleware } from './common/http/correlation-id.middleware';
import { StructuredLogger } from './common/logger/structured.logger';
import { AppConfigService } from './config/app-config.service';
import { HookRouteMetricsService } from './modules/telemetry/hookroute-metrics.service';

jest.mock('@nestjs/core', () => ({
    NestFactory: {
        create: jest.fn(),
    },
}));

jest.mock('@nestjs/swagger', () => {
    const builder = jest.fn().mockImplementation(() => ({
        setTitle: jest.fn().mockReturnThis(),
        setDescription: jest.fn().mockReturnThis(),
        setVersion: jest.fn().mockReturnThis(),
        addApiKey: jest.fn().mockReturnThis(),
        addTag: jest.fn().mockReturnThis(),
        build: jest.fn().mockReturnValue({ title: 'HookRoute Backend' }),
    }));

    return {
        DocumentBuilder: builder,
        SwaggerModule: {
            createDocument: jest.fn().mockReturnValue({ openapi: '3.0.0' }),
            setup: jest.fn(),
        },
    };
});

describe('bootstrapHttp', () => {
    const createApp = (port = 8080) => {
        const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
        const metrics = { recordHttpRequest: jest.fn() };
        const config = new AppConfigService({ PORT: String(port) });

        const app = {
            get: jest.fn((token: unknown) => {
                if (token === StructuredLogger) {
                    return logger;
                }
                if (token === HookRouteMetricsService) {
                    return metrics;
                }
                if (token === AppConfigService) {
                    return config;
                }
                throw new Error(`Unexpected token: ${String(token)}`);
            }),
            useLogger: jest.fn(),
            flushLogs: jest.fn(),
            disable: jest.fn(),
            useBodyParser: jest.fn(),
            setGlobalPrefix: jest.fn(),
            enableShutdownHooks: jest.fn(),
            enableCors: jest.fn(),
            use: jest.fn(),
            useGlobalFilters: jest.fn(),
            useGlobalPipes: jest.fn(),
            listen: jest.fn().mockResolvedValue(undefined),
        };

        return { app, logger, metrics, config };
    };

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('configures rawBody parser limits, security headers, telemetry middlewares, exception filter, and port', async () => {
        const { app, logger } = createApp(4000);
        jest.mocked(NestFactory.create).mockResolvedValue(app as never);
        class TestModule {}

        await bootstrapHttp(TestModule);

        expect(NestFactory.create).toHaveBeenCalledWith(TestModule, {
            rawBody: true,
            bodyParser: false,
            bufferLogs: true,
        });
        expect(app.useLogger).toHaveBeenCalledWith(logger);
        expect(app.flushLogs).toHaveBeenCalledTimes(1);
        expect(app.disable).toHaveBeenCalledWith('x-powered-by');
        expect(app.useBodyParser).toHaveBeenNthCalledWith(1, 'json', { limit: '1mb' });
        expect(app.useBodyParser).toHaveBeenNthCalledWith(2, 'urlencoded', { extended: true, limit: '1mb' });
        expect(app.enableShutdownHooks).toHaveBeenCalledTimes(1);
        expect(app.setGlobalPrefix).toHaveBeenCalledWith('api');
        expect(app.enableCors).toHaveBeenCalledTimes(1);
        expect(app.use).toHaveBeenCalledTimes(2);
        expect(app.use).toHaveBeenNthCalledWith(1, correlationIdMiddleware);
        expect(typeof app.use.mock.calls[1][0]).toBe('function');
        expect(app.useGlobalFilters).toHaveBeenCalledWith(expect.any(ApiExceptionFilter));
        expect(app.useGlobalPipes).toHaveBeenCalledWith(
            expect.objectContaining({
                isTransformEnabled: true,
                validatorOptions: expect.objectContaining({ whitelist: true, forbidNonWhitelisted: true }),
            }),
        );

        const builder = jest.mocked(DocumentBuilder).mock.results[0].value;
        expect(builder.setTitle).toHaveBeenCalledWith('HookRoute Backend');
        expect(builder.setDescription).toHaveBeenCalledWith(
            'API para ingestão, fila e processamento de eventos webhooks com NestJS e BullMQ.',
        );
        expect(builder.setVersion).toHaveBeenCalledWith('1.0');
        expect(builder.addApiKey).toHaveBeenCalledWith(
            { type: 'apiKey', name: 'x-admin-api-key', in: 'header', description: 'Administrative API key.' },
            'admin-api-key',
        );
        expect(builder.addTag).toHaveBeenNthCalledWith(1, 'ingestion', 'Recepção e publicação de eventos em fila');
        expect(builder.addTag).toHaveBeenNthCalledWith(2, 'events', 'Inspeção de eventos e falhas');
        expect(builder.addTag).toHaveBeenNthCalledWith(3, 'observability', 'Health checks e métricas operacionais');
        expect(SwaggerModule.createDocument).toHaveBeenCalledWith(app, { title: 'HookRoute Backend' });
        expect(SwaggerModule.setup).toHaveBeenCalledWith('docs', app, { openapi: '3.0.0' });
        expect(app.listen).toHaveBeenCalledWith(4000);
        expect(logger.info).toHaveBeenCalledWith('HTTP API listening', {
            code_function: 'bootstrapHttp',
            port: 4000,
        });
    });
});
