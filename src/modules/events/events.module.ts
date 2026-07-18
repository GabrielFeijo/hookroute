import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EventAuditService } from './event-audit.service';
import { EventsController } from './events.controller';

@Module({
    imports: [PrismaModule],
    controllers: [EventsController],
    providers: [EventAuditService],
    exports: [EventAuditService],
})
export class EventsModule { }
