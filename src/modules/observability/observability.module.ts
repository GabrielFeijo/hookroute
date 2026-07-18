import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { QueueModule } from '../queue/queue.module';
import { ObservabilityController } from './observability.controller';
import { ObservabilityService } from './observability.service';

@Module({
    imports: [PrismaModule, QueueModule],
    controllers: [ObservabilityController],
    providers: [ObservabilityService],
})
export class ObservabilityModule { }
