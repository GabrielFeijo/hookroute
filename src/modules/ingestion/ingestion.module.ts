import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { QueueModule } from '../queue/queue.module';
import { IngestionController } from './ingestion.controller';
import { IngestionService } from './ingestion.service';
import { WebhookSignatureGuard } from './security/webhook-signature.guard';
import { WebhookSignatureService } from './security/webhook-signature.service';

@Module({
    imports: [QueueModule, EventsModule],
    controllers: [IngestionController],
    providers: [IngestionService, WebhookSignatureGuard, WebhookSignatureService],
})
export class IngestionModule { }
