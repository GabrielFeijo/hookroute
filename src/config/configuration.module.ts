import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TelemetryModule } from '../modules/telemetry/telemetry.module';
import { AppConfigService } from './app-config.service';
import { validateEnvironment } from './environment';

@Global()
@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            cache: true,
            validate: validateEnvironment,
        }),
        TelemetryModule,
    ],
    providers: [
        {
            provide: AppConfigService,
            useFactory: () => new AppConfigService(process.env),
        },
    ],
    exports: [AppConfigService, TelemetryModule],
})
export class ConfigurationModule {}
