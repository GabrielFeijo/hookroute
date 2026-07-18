import { Module } from '@nestjs/common';
import { EventsModule } from './modules/events/events.module';
import { IngestionModule } from './modules/ingestion/ingestion.module';
import { ObservabilityModule } from './modules/observability/observability.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { QueueModule } from './modules/queue/queue.module';

@Module({
    imports: [PrismaModule, EventsModule, IngestionModule, QueueModule, ObservabilityModule],
})
export class ApiAppModule { }
