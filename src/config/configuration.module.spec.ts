import { Test } from '@nestjs/testing';
import { StructuredLogger } from '../common/logger/structured.logger';
import { HookRouteMetricsService } from '../modules/telemetry/hookroute-metrics.service';
import { AppConfigService } from './app-config.service';
import { ConfigurationModule } from './configuration.module';

describe('ConfigurationModule', () => {
    it('provides global AppConfigService and telemetry services', async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [ConfigurationModule],
        }).compile();

        await moduleRef.init();
        const config = moduleRef.get(AppConfigService);
        expect(config).toBeInstanceOf(AppConfigService);
        expect(config.port).toBeGreaterThan(0);
        expect(moduleRef.get(HookRouteMetricsService)).toBeInstanceOf(HookRouteMetricsService);
        expect(moduleRef.get(StructuredLogger)).toBeInstanceOf(StructuredLogger);
        await moduleRef.close();
    });
});
