import { Test } from '@nestjs/testing';
import { AppConfigService } from './app-config.service';
import { ConfigurationModule } from './configuration.module';

describe('ConfigurationModule', () => {
    it('provides a global AppConfigService backed by validated environment settings', async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [ConfigurationModule],
        }).compile();

        const config = moduleRef.get(AppConfigService);
        expect(config).toBeInstanceOf(AppConfigService);
        expect(config.port).toBeGreaterThan(0);
    });
});
