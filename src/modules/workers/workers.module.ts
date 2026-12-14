import { Module } from '@nestjs/common';
import { EgressModule } from '../egress/egress.module';
import { EventsModule } from '../events/events.module';
import { ObservabilityModule } from '../observability/observability.module';
import { QueueModule } from '../queue/queue.module';
import { WebhookWorker } from './webhook.worker';
import { WorkerHealthServer } from './worker-health.server';

@Module({
    imports: [QueueModule, EgressModule, EventsModule, ObservabilityModule],
    providers: [WebhookWorker, WorkerHealthServer],
    exports: [WorkerHealthServer],
})
export class WorkersModule {}
