import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import type { Request, Response } from 'express';
import type { HookRouteMetricsService } from '../../modules/telemetry/hookroute-metrics.service';
import { createHttpMetricsMiddleware, resolveRequestUri } from './http-metrics.middleware';

describe('http-metrics.middleware', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('normalizes matched Express route templates and bounds unmatched URLs to UNKNOWN', () => {
        expect(
            resolveRequestUri({
                baseUrl: '/api/events',
                route: { path: '/:id/replay' },
            } as unknown as Request),
        ).toBe('/api/events/:id/replay');

        expect(
            resolveRequestUri({
                baseUrl: '/api/events',
                route: { path: '/' },
            } as unknown as Request),
        ).toBe('/api/events');

        expect(
            resolveRequestUri({
                route: { path: '/' },
            } as unknown as Request),
        ).toBe('/');

        expect(
            resolveRequestUri({
                route: { path: '' },
            } as unknown as Request),
        ).toBe('/');

        expect(
            resolveRequestUri({
                originalUrl: '/api/ingestion/webhooks/?foo=bar',
            } as unknown as Request),
        ).toBe('/api/ingestion/webhooks');

        expect(
            resolveRequestUri({
                url: '/api/health?probe=1',
            } as unknown as Request),
        ).toBe('/api/health');

        expect(
            resolveRequestUri({
                originalUrl: '/random/attacker/path/12345',
            } as unknown as Request),
        ).toBe('UNKNOWN');

        expect(resolveRequestUri({} as unknown as Request)).toBe('UNKNOWN');
    });

    it('records HTTP request duration when response finishes', () => {
        jest.spyOn(performance, 'now').mockReturnValueOnce(100).mockReturnValueOnce(127.5);
        const recordHttpRequest = jest.fn();
        const middleware = createHttpMetricsMiddleware({
            recordHttpRequest,
        } as unknown as HookRouteMetricsService);

        const request = {
            method: 'POST',
            baseUrl: '',
            route: { path: '/api/ingestion/webhooks' },
        } as unknown as Request;
        const responseEmitter = new EventEmitter();
        const response = Object.assign(responseEmitter, { statusCode: 202 }) as unknown as Response;
        const next = jest.fn();

        middleware(request, response, next);
        expect(next).toHaveBeenCalledTimes(1);
        expect(recordHttpRequest).not.toHaveBeenCalled();

        responseEmitter.emit('finish');
        expect(recordHttpRequest).toHaveBeenCalledWith('POST', '/api/ingestion/webhooks', 202, 27.5);
    });
});
