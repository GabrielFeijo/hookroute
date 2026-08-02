import { Module } from '@nestjs/common';
import { ConfigurationModule } from './config/configuration.module';
import { WorkersModule } from './modules/workers/workers.module';

@Module({
    imports: [ConfigurationModule, WorkersModule],
})
export class WorkerAppModule {}
