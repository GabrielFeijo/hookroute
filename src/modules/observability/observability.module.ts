import { Module } from '@nestjs/common';
import { AdminApiKeyGuard } from '../../common/security/admin-api-key.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { QueueModule } from '../queue/queue.module';
import { ObservabilityController } from './observability.controller';
import { ObservabilityService } from './observability.service';
import { PipelineGaugeCollector } from './pipeline-gauge.collector';

@Module({
    imports: [PrismaModule, QueueModule],
    controllers: [ObservabilityController],
    providers: [ObservabilityService, PipelineGaugeCollector, AdminApiKeyGuard],
    exports: [ObservabilityService],
})
export class ObservabilityModule {}
