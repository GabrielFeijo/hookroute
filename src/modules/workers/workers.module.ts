import { Module } from '@nestjs/common';
import { EgressModule } from '../egress/egress.module';
import { EventsModule } from '../events/events.module';
import { QueueModule } from '../queue/queue.module';
import { WebhookWorker } from './webhook.worker';

@Module({
    imports: [QueueModule, EgressModule, EventsModule],
    providers: [WebhookWorker],
})
export class WorkersModule { }
