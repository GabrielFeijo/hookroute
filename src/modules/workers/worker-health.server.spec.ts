import type { Server } from 'node:http';
import type { StructuredLogger } from '../../common/logger/structured.logger';
import { AppConfigService } from '../../config/app-config.service';
import { HealthStatus } from '../../domain/enums';
import type { ObservabilityService } from '../observability/observability.service';
import { WorkerHealthServer } from './worker-health.server';

describe('WorkerHealthServer', () => {
    it('serves 200/503 health checks on /health and /api/health, 404 elsewhere, and shuts down idempotently', async () => {
        const observabilityService = {
            health: jest
                .fn()
                .mockResolvedValueOnce({ status: HealthStatus.OK, checks: {} })
                .mockResolvedValueOnce({ status: HealthStatus.DEGRADED, checks: {} }),
        };
        const logger = { info: jest.fn() };
        const config = new AppConfigService({});
        const server = new WorkerHealthServer(
            observabilityService as unknown as ObservabilityService,
            config,
            logger as unknown as StructuredLogger,
        );

        await server.stop();

        const port = await server.start(0);
        expect(port).toBeGreaterThan(0);
        expect(await server.start()).toBe(port);
        expect(logger.info).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith('Worker management health server listening', {
            code_function: 'WorkerHealthServer.start',
            port,
        });

        const okResp = await fetch(`http://127.0.0.1:${port}/health?probe=1`);
        expect(okResp.status).toBe(200);
        await expect(okResp.json()).resolves.toEqual({ status: HealthStatus.OK, checks: {} });

        const degradedResp = await fetch(`http://127.0.0.1:${port}/api/health`);
        expect(degradedResp.status).toBe(503);
        await expect(degradedResp.json()).resolves.toEqual({ status: HealthStatus.DEGRADED, checks: {} });

        const notFoundResp = await fetch(`http://127.0.0.1:${port}/unknown`);
        expect(notFoundResp.status).toBe(404);

        const postResp = await fetch(`http://127.0.0.1:${port}/health`, { method: 'POST' });
        expect(postResp.status).toBe(404);

        await server.onModuleDestroy();
    });

    it('handles string server address fallback and close errors gracefully', async () => {
        const observabilityService = { health: jest.fn() };
        const logger = { info: jest.fn() };
        const config = new AppConfigService({ WORKER_MANAGEMENT_PORT: '8081' });
        const server = new WorkerHealthServer(
            observabilityService as unknown as ObservabilityService,
            config,
            logger as unknown as StructuredLogger,
        );

        const internal = server as unknown as {
            server: Server | null;
            resolveBoundPort: (fallback: number) => number;
            handleRequest: (
                req: { method?: string; url?: string },
                res: { writeHead: jest.Mock; end: jest.Mock },
            ) => Promise<void>;
        };

        internal.server = {
            address: () => 'pipe-address',
            close: (cb: (err?: Error) => void) => cb(new Error('close failure')),
        } as unknown as Server;

        expect(internal.resolveBoundPort(8081)).toBe(8081);

        const writeHead = jest.fn();
        const end = jest.fn();
        await internal.handleRequest({ method: 'GET' }, { writeHead, end });
        expect(writeHead).toHaveBeenCalledWith(404, { 'Content-Type': 'application/json' });

        await expect(server.stop()).rejects.toThrow('close failure');
    });
});
