import './bootstrap-env';
import './observability/bootstrap-otel-worker';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { StructuredLogger } from './common/logger/structured.logger';
import { WorkerHealthServer } from './modules/workers/worker-health.server';
import { WorkerAppModule } from './worker-app.module';

async function bootstrap() {
    const app = await NestFactory.createApplicationContext(WorkerAppModule, {
        bufferLogs: true,
    });
    const logger = app.get(StructuredLogger);
    app.useLogger(logger);
    app.flushLogs();
    app.enableShutdownHooks();

    const healthServer = app.get(WorkerHealthServer);
    await healthServer.start();

    logger.info('Worker process started and listening for queued jobs.', {
        code_function: 'workerBootstrap',
    });
}

void bootstrap();
