import { StructuredLogger } from './common/logger/structured.logger';
import { WorkerHealthServer } from './modules/workers/worker-health.server';

describe('main entrypoints', () => {
    afterEach(() => {
        jest.resetModules();
        jest.clearAllMocks();
    });

    it('initializes OpenTelemetry for hookroute-api and bootstraps the full application module', () => {
        const startOtel = jest.fn();
        const bootstrapHttp = jest.fn();
        class MockAppModule {}

        jest.isolateModules(() => {
            jest.doMock('./observability/otel-sdk', () => ({ startOtel }));
            jest.doMock('./bootstrap-http', () => ({ bootstrapHttp }));
            jest.doMock('./app.module', () => ({ AppModule: MockAppModule }));

            require('./main');
        });

        expect(startOtel).toHaveBeenCalledWith('hookroute-api');
        expect(bootstrapHttp).toHaveBeenCalledWith(MockAppModule);
    });

    it('initializes OpenTelemetry for hookroute-api and bootstraps the API-only application module', () => {
        const startOtel = jest.fn();
        const bootstrapHttp = jest.fn();
        class MockApiAppModule {}

        jest.isolateModules(() => {
            jest.doMock('./observability/otel-sdk', () => ({ startOtel }));
            jest.doMock('./bootstrap-http', () => ({ bootstrapHttp }));
            jest.doMock('./api-app.module', () => ({ ApiAppModule: MockApiAppModule }));

            require('./api-main');
        });

        expect(startOtel).toHaveBeenCalledWith('hookroute-api');
        expect(bootstrapHttp).toHaveBeenCalledWith(MockApiAppModule);
    });

    it('initializes OpenTelemetry for hookroute-worker, starts management health server, and logs readiness', async () => {
        const startOtel = jest.fn();
        const info = jest.fn();
        const startHealthServer = jest.fn().mockResolvedValue(8081);
        const useLogger = jest.fn();
        const flushLogs = jest.fn();
        const enableShutdownHooks = jest.fn();
        const get = jest.fn((token: unknown) => {
            if (token === StructuredLogger) {
                return { info };
            }
            if (token === WorkerHealthServer) {
                return { start: startHealthServer };
            }
            throw new Error(`Unexpected token: ${String(token)}`);
        });
        const createApplicationContext = jest.fn().mockResolvedValue({
            get,
            useLogger,
            flushLogs,
            enableShutdownHooks,
        });
        class MockWorkerAppModule {}

        await jest.isolateModulesAsync(async () => {
            jest.doMock('./observability/otel-sdk', () => ({ startOtel }));
            jest.doMock('@nestjs/core', () => ({
                NestFactory: { createApplicationContext },
            }));
            jest.doMock('./common/logger/structured.logger', () => ({ StructuredLogger }));
            jest.doMock('./modules/workers/worker-health.server', () => ({ WorkerHealthServer }));
            jest.doMock('./worker-app.module', () => ({ WorkerAppModule: MockWorkerAppModule }));

            require('./worker-main');
            await new Promise(process.nextTick);
        });

        expect(startOtel).toHaveBeenCalledWith('hookroute-worker');
        expect(createApplicationContext).toHaveBeenCalledWith(MockWorkerAppModule, { bufferLogs: true });
        expect(useLogger).toHaveBeenCalledWith({ info });
        expect(flushLogs).toHaveBeenCalledTimes(1);
        expect(enableShutdownHooks).toHaveBeenCalledTimes(1);
        expect(startHealthServer).toHaveBeenCalledTimes(1);
        expect(info).toHaveBeenCalledWith('Worker process started and listening for queued jobs.', {
            code_function: 'workerBootstrap',
        });
    });
});
