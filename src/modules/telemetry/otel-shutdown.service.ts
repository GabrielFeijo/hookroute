import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { shutdownOtel } from '../../observability/otel-sdk';

@Injectable()
export class OtelShutdownService implements OnApplicationShutdown {
    async onApplicationShutdown() {
        await shutdownOtel();
    }
}
