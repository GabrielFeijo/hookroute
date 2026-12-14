import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { AppConfigService } from '../../config/app-config.service';
import { HealthStatus } from '../../domain/enums';
import { ObservabilityService } from '../observability/observability.service';

@Injectable()
export class WorkerHealthServer implements OnModuleDestroy {
    private server: Server | null = null;

    constructor(
        private readonly observabilityService: ObservabilityService,
        private readonly config: AppConfigService,
        private readonly logger: StructuredLogger,
    ) {}

    async start(port = this.config.workerManagementPort): Promise<number> {
        if (this.server) {
            return this.resolveBoundPort(port);
        }

        const server = createServer((request, response) => {
            void this.handleRequest(request, response);
        });

        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, '0.0.0.0', () => {
                server.removeListener('error', reject);
                resolve();
            });
        });

        this.server = server;
        const boundPort = this.resolveBoundPort(port);
        this.logger.info('Worker management health server listening', {
            code_function: 'WorkerHealthServer.start',
            port: boundPort,
        });

        return boundPort;
    }

    async stop(): Promise<void> {
        if (!this.server) {
            return;
        }

        const active = this.server;
        this.server = null;
        await new Promise<void>((resolve, reject) => {
            active.close((error) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve();
            });
        });
    }

    async onModuleDestroy(): Promise<void> {
        await this.stop();
    }

    private resolveBoundPort(fallbackPort: number): number {
        const address = this.server?.address();
        if (address && typeof address === 'object') {
            return address.port;
        }

        return fallbackPort;
    }

    private async handleRequest(request: IncomingMessage, response: ServerResponse) {
        const pathname = (request.url ?? '').split('?')[0];
        if (request.method !== 'GET' || (pathname !== '/health' && pathname !== '/api/health')) {
            response.writeHead(404, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ statusCode: 404, message: 'Not Found' }));
            return;
        }

        const health = await this.observabilityService.health();
        const statusCode = health.status === HealthStatus.OK ? 200 : 503;
        response.writeHead(statusCode, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(health));
    }
}
