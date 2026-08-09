import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { bootstrapHttp } from './bootstrap-http';
import { correlationIdMiddleware } from './common/http/correlation-id.middleware';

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
    const createApp = () => ({
        setGlobalPrefix: jest.fn(),
        enableShutdownHooks: jest.fn(),
        enableCors: jest.fn(),
        use: jest.fn(),
        useGlobalPipes: jest.fn(),
        listen: jest.fn().mockResolvedValue(undefined),
    });

    afterEach(() => {
        jest.clearAllMocks();
        delete process.env.PORT;
    });

    it('configures the Nest HTTP app and listens on the configured port', async () => {
        process.env.PORT = '4000';
        const app = createApp();
        jest.mocked(NestFactory.create).mockResolvedValue(app as any);
        class TestModule {}

        await bootstrapHttp(TestModule);

        expect(NestFactory.create).toHaveBeenCalledWith(TestModule, { rawBody: true });
        expect(app.setGlobalPrefix).toHaveBeenCalledWith('api');
        expect(app.enableShutdownHooks).toHaveBeenCalled();
        expect(app.enableCors).toHaveBeenCalled();
        expect(app.use).toHaveBeenNthCalledWith(1, correlationIdMiddleware);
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
        expect(app.listen).toHaveBeenCalledWith('4000');
    });

    it('rebuilds rawBody from parsed body and uses the default port', async () => {
        const app = createApp();
        jest.mocked(NestFactory.create).mockResolvedValue(app as any);

        await bootstrapHttp(class TestModule {});

        const rawBodyMiddleware = app.use.mock.calls[1][0];
        const request = { body: { eventType: 'order.created' } };
        const next = jest.fn();

        rawBodyMiddleware(request, {}, next);

        expect(request).toEqual({
            body: { eventType: 'order.created' },
            rawBody: Buffer.from(JSON.stringify({ eventType: 'order.created' })),
        });
        expect(next).toHaveBeenCalled();
        expect(app.listen).toHaveBeenCalledWith(8080);
    });

    it('leaves an existing rawBody untouched', async () => {
        const app = createApp();
        jest.mocked(NestFactory.create).mockResolvedValue(app as any);

        await bootstrapHttp(class TestModule {});

        const rawBodyMiddleware = app.use.mock.calls[1][0];
        const rawBody = Buffer.from('signed');
        const request = { body: { eventType: 'order.created' }, rawBody };

        rawBodyMiddleware(request, {}, jest.fn());

        expect(request.rawBody).toBe(rawBody);
    });
});
