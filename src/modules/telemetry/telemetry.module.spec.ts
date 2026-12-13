import { Test } from '@nestjs/testing';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { HookRouteMetricsService } from './hookroute-metrics.service';
import { RuntimeMetricsCollector } from './runtime-metrics.collector';
import { TelemetryModule } from './telemetry.module';

describe('TelemetryModule', () => {
    it('provides and exports global telemetry services', async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [TelemetryModule],
        }).compile();

        await moduleRef.init();
        expect(moduleRef.get(HookRouteMetricsService)).toBeInstanceOf(HookRouteMetricsService);
        expect(moduleRef.get(StructuredLogger)).toBeInstanceOf(StructuredLogger);
        expect(moduleRef.get(RuntimeMetricsCollector)).toBeInstanceOf(RuntimeMetricsCollector);
        await moduleRef.close();
    });
});
