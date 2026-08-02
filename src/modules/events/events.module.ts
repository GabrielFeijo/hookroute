import { Module } from '@nestjs/common';
import { AdminApiKeyGuard } from '../../common/security/admin-api-key.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { QueueModule } from '../queue/queue.module';
import { EventAuditService } from './event-audit.service';
import { EventReplayService } from './event-replay.service';
import { EventsController } from './events.controller';

@Module({
    imports: [PrismaModule, QueueModule],
    controllers: [EventsController],
    providers: [EventAuditService, EventReplayService, AdminApiKeyGuard],
    exports: [EventAuditService, EventReplayService],
})
export class EventsModule {}
