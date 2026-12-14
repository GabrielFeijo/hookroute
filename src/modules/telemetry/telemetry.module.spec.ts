import { Test } from '@nestjs/testing';
import { StructuredLogger } from '../../common/logger/structured.logger';
import * as otelSdk from '../../observability/otel-sdk';
import { HookRouteMetricsService } from './hookroute-metrics.service';
import { OtelShutdownService } from './otel-shutdown.service';
import { RuntimeMetricsCollector } from './runtime-metrics.collector';
import { TelemetryModule } from './telemetry.module';

describe('TelemetryModule', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('provides global telemetry services and flushes OpenTelemetry SDK on shutdown', async () => {
        const shutdownSpy = jest.spyOn(otelSdk, 'shutdownOtel').mockResolvedValue(undefined);
        const moduleRef = await Test.createTestingModule({
            imports: [TelemetryModule],
        }).compile();

        await moduleRef.init();
        expect(moduleRef.get(HookRouteMetricsService)).toBeInstanceOf(HookRouteMetricsService);
        expect(moduleRef.get(StructuredLogger)).toBeInstanceOf(StructuredLogger);
        expect(moduleRef.get(RuntimeMetricsCollector)).toBeInstanceOf(RuntimeMetricsCollector);
        expect(moduleRef.get(OtelShutdownService)).toBeInstanceOf(OtelShutdownService);

        await moduleRef.close();
        expect(shutdownSpy).toHaveBeenCalledTimes(1);
    });
});
