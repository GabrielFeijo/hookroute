import './bootstrap-env';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerAppModule } from './worker-app.module';

async function bootstrap() {
    const logger = new Logger('WorkerBootstrap');
    const app = await NestFactory.createApplicationContext(WorkerAppModule);
    app.enableShutdownHooks();
    logger.log('Worker process started and listening for queued jobs.');
}

bootstrap();
