describe('main entrypoints', () => {
    afterEach(() => {
        jest.resetModules();
        jest.clearAllMocks();
    });

    it('bootstraps the full application module', () => {
        const bootstrapHttp = jest.fn();
        class MockAppModule {}

        jest.isolateModules(() => {
            jest.doMock('./bootstrap-http', () => ({ bootstrapHttp }));
            jest.doMock('./app.module', () => ({ AppModule: MockAppModule }));

            require('./main');
        });

        expect(bootstrapHttp).toHaveBeenCalledWith(MockAppModule);
    });

    it('bootstraps the API-only application module', () => {
        const bootstrapHttp = jest.fn();
        class MockApiAppModule {}

        jest.isolateModules(() => {
            jest.doMock('./bootstrap-http', () => ({ bootstrapHttp }));
            jest.doMock('./api-app.module', () => ({ ApiAppModule: MockApiAppModule }));

            require('./api-main');
        });

        expect(bootstrapHttp).toHaveBeenCalledWith(MockApiAppModule);
    });

    it('bootstraps the worker application context', async () => {
        const enableShutdownHooks = jest.fn();
        const createApplicationContext = jest.fn().mockResolvedValue({ enableShutdownHooks });
        const log = jest.fn();
        const Logger = jest.fn().mockImplementation(() => ({ log }));
        class MockWorkerAppModule {}

        await jest.isolateModulesAsync(async () => {
            jest.doMock('@nestjs/core', () => ({
                NestFactory: { createApplicationContext },
            }));
            jest.doMock('@nestjs/common', () => ({
                ...jest.requireActual('@nestjs/common'),
                Logger,
            }));
            jest.doMock('./worker-app.module', () => ({ WorkerAppModule: MockWorkerAppModule }));

            require('./worker-main');
            await Promise.resolve();
        });

        expect(Logger).toHaveBeenCalledWith('WorkerBootstrap');
        expect(createApplicationContext).toHaveBeenCalledWith(MockWorkerAppModule);
        expect(enableShutdownHooks).toHaveBeenCalled();
        expect(log).toHaveBeenCalledWith('Worker process started and listening for queued jobs.');
    });
});
