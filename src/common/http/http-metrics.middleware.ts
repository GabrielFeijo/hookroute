import { performance } from 'node:perf_hooks';
import type { NextFunction, Request, Response } from 'express';
import type { HookRouteMetricsService } from '../../modules/telemetry/hookroute-metrics.service';

const KNOWN_STATIC_URIS = new Set([
    '/api/ingestion/webhooks',
    '/api/events',
    '/api/events/failures',
    '/api/health',
    '/api/metrics',
]);

export function resolveRequestUri(request: Request): string {
    const routePath = (request as Request & { route?: { path?: unknown } }).route?.path;
    if (typeof routePath === 'string') {
        const combined = `${request.baseUrl ?? ''}${routePath}`;
        const normalized = combined.length > 1 ? combined.replace(/\/+$/, '') : combined;
        return normalized || '/';
    }

    const rawUrl = (request.originalUrl ?? request.url ?? '').split('?')[0];
    const cleaned = rawUrl.length > 1 ? rawUrl.replace(/\/+$/, '') : rawUrl;
    if (KNOWN_STATIC_URIS.has(cleaned)) {
        return cleaned;
    }

    return 'UNKNOWN';
}

export function createHttpMetricsMiddleware(metricsService: HookRouteMetricsService) {
    return (request: Request, response: Response, next: NextFunction) => {
        const startedAt = performance.now();

        response.on('finish', () => {
            const durationMs = performance.now() - startedAt;
            const uri = resolveRequestUri(request);
            metricsService.recordHttpRequest(request.method, uri, response.statusCode, durationMs);
        });

        next();
    };
}
