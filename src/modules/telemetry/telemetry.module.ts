import { Global, Module } from '@nestjs/common';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { HookRouteMetricsService } from './hookroute-metrics.service';
import { OtelShutdownService } from './otel-shutdown.service';
import { RuntimeMetricsCollector } from './runtime-metrics.collector';

@Global()
@Module({
    providers: [HookRouteMetricsService, StructuredLogger, RuntimeMetricsCollector, OtelShutdownService],
    exports: [HookRouteMetricsService, StructuredLogger],
})
export class TelemetryModule {}
