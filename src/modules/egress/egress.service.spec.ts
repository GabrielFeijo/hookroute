import { propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { runWithLogContext } from '../../common/context/request-context';
import type { StructuredLogger } from '../../common/logger/structured.logger';
import { AppConfigService } from '../../config/app-config.service';
import { CircuitState, EgressMode, EgressOutcome } from '../../domain/enums';
import type { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';
import { EgressService } from './egress.service';

describe('EgressService', () => {
    afterEach(() => {
        delete process.env.EGRESS_TIMEOUT_MS;
        delete process.env.EGRESS_SIMULATED_LATENCY_MS;
        delete process.env.EGRESS_CIRCUIT_FAILURE_THRESHOLD;
        delete process.env.EGRESS_CIRCUIT_OPEN_MS;
        delete process.env.EGRESS_MODE;
        delete process.env.EGRESS_ALLOW_PAYLOAD_SIMULATION;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('dispatches with CLIENT span, metrics, and simulated latency when simulation is permitted', async () => {
        const setAttribute = jest.fn();
        const recordException = jest.fn();
        const setStatus = jest.fn();
        const end = jest.fn();
        const startActiveSpan = jest.fn((_name, _opts, fn) => fn({ setAttribute, recordException, setStatus, end }));
        jest.spyOn(trace, 'getTracer').mockReturnValue({
            startActiveSpan,
        } as unknown as ReturnType<typeof trace.getTracer>);

        const metrics = {
            recordCircuitState: jest.fn(),
            recordCircuitTransition: jest.fn(),
            recordEgress: jest.fn(),
        };
        const logger = { debug: jest.fn(), warn: jest.fn() };
        const service = new EgressService(
            new AppConfigService({ EGRESS_ALLOW_PAYLOAD_SIMULATION: 'true' }),
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

        const destination = 'https://example.com/webhooks/order.created';
        await expect(
            service.dispatch(destination, {
                data: { id: 'abc-123', simulate: { delayMs: 1, statusCode: 202 } },
            }),
        ).resolves.toEqual(
            expect.objectContaining({
                dispatched: true,
                destination,
                statusCode: 202,
                circuitState: CircuitState.CLOSED,
            }),
        );

        expect(startActiveSpan).toHaveBeenCalledWith(
            'egress dispatch',
            {
                kind: SpanKind.CLIENT,
                attributes: {
                    'peer.service': 'webhook-destination',
                    'url.full': destination,
                    'http.request.method': 'POST',
                    'hookroute.egress.mode': EgressMode.SIMULATED,
                },
            },
            expect.any(Function),
        );
        expect(setAttribute).toHaveBeenCalledWith('http.response.status_code', 202);
        expect(metrics.recordCircuitState).toHaveBeenCalledWith(destination, CircuitState.CLOSED);
        expect(metrics.recordEgress).toHaveBeenCalledWith(EgressOutcome.SUCCESS, 202, expect.any(Number));
        expect(logger.debug).toHaveBeenCalledWith('Dispatching webhook payload to destination', {
            code_function: 'EgressService.dispatch',
            destination,
            mode: EgressMode.SIMULATED,
        });
        expect(end).toHaveBeenCalledTimes(1);
    });

    it('ignores untrusted payload.data.simulate overrides when EGRESS_ALLOW_PAYLOAD_SIMULATION is false', async () => {
        const service = new EgressService(
            new AppConfigService({
                EGRESS_MODE: 'simulated',
                EGRESS_SIMULATED_LATENCY_MS: '1',
                EGRESS_ALLOW_PAYLOAD_SIMULATION: 'false',
            }),
        );

        await expect(
            service.dispatch('https://example.com/webhooks/hardened', {
                data: { simulate: { statusCode: 503, delayMs: 99999 } },
            }),
        ).resolves.toEqual(expect.objectContaining({ statusCode: 200 }));
    });

    it('uses default status and configured latency when no valid simulation exists', async () => {
        process.env.EGRESS_SIMULATED_LATENCY_MS = '1';
        const service = new EgressService();

        await expect(service.dispatch('https://example.com/webhooks/defaults', { data: {} })).resolves.toEqual(
            expect.objectContaining({ statusCode: 200, destination: 'https://example.com/webhooks/defaults' }),
        );
        await expect(service.dispatch('https://example.com/webhooks/primitive', undefined)).resolves.toEqual(
            expect.objectContaining({ statusCode: 200 }),
        );
        await expect(service.dispatch('https://example.com/webhooks/missing-data', {})).resolves.toEqual(
            expect.objectContaining({ statusCode: 200 }),
        );
        await expect(service.dispatch('https://example.com/webhooks/array-data', { data: [] })).resolves.toEqual(
            expect.objectContaining({ statusCode: 200 }),
        );
        await expect(
            service.dispatch('https://example.com/webhooks/array-simulate', { data: { simulate: [] } }),
        ).resolves.toEqual(expect.objectContaining({ statusCode: 200 }));
        await expect(
            service.dispatch('https://example.com/webhooks/string-simulate-values', {
                data: { simulate: { statusCode: '500', delayMs: '1000' } },
            }),
        ).resolves.toEqual(expect.objectContaining({ statusCode: 200 }));
    });

    it('posts to real destination with SSRF redirect:error and idempotency, correlation, and traceparent headers', async () => {
        jest.spyOn(propagation, 'inject').mockImplementation((_ctx, carrier) => {
            (carrier as Record<string, string>).traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
        });
        const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ status: 202 } as Response);
        const service = new EgressService(new AppConfigService({ EGRESS_MODE: 'real' }));

        const payload = {
            eventType: 'order.created',
            idempotencyKey: 'evt_123',
            auditEventId: 'audit-1',
            correlationId: 'corr-payload',
            data: { id: 'abc-123' },
        };

        await runWithLogContext({ correlationId: 'corr-ctx' }, async () => {
            await expect(service.dispatch('https://webhook.site/test/order.created', payload)).resolves.toEqual(
                expect.objectContaining({
                    dispatched: true,
                    destination: 'https://webhook.site/test/order.created',
                    statusCode: 202,
                }),
            );
        });

        expect(fetchSpy).toHaveBeenCalledWith(
            'https://webhook.site/test/order.created',
            expect.objectContaining({
                method: 'POST',
                redirect: 'error',
                body: JSON.stringify(payload),
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'User-Agent': 'HookRoute/0.1.0',
                    'Idempotency-Key': 'evt_123',
                    'X-Correlation-ID': 'corr-ctx',
                    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                },
            }),
        );

        await service.dispatch('https://webhook.site/test/fallback-headers', {
            auditEventId: 'audit-only',
            correlationId: 'corr-from-payload',
            data: {},
        });
        expect(fetchSpy).toHaveBeenLastCalledWith(
            'https://webhook.site/test/fallback-headers',
            expect.objectContaining({
                headers: expect.objectContaining({
                    'Idempotency-Key': 'audit-only',
                    'X-Correlation-ID': 'corr-from-payload',
                }),
            }),
        );

        await service.dispatch('https://webhook.site/test/primitive-payload', 'raw');
        expect(fetchSpy).toHaveBeenLastCalledWith(
            'https://webhook.site/test/primitive-payload',
            expect.objectContaining({
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'User-Agent': 'HookRoute/0.1.0',
                    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                },
            }),
        );
    });

    it('rethrows real egress failures (including non-Error rejections) and marks span ERROR', async () => {
        const recordException = jest.fn();
        const setStatus = jest.fn();
        const end = jest.fn();
        jest.spyOn(trace, 'getTracer').mockReturnValue({
            startActiveSpan: jest.fn((_name, _opts, fn) =>
                fn({ setAttribute: jest.fn(), recordException, setStatus, end }),
            ),
        } as unknown as ReturnType<typeof trace.getTracer>);

        const networkError = new TypeError('fetch failed');
        jest.spyOn(global, 'fetch').mockRejectedValueOnce(networkError).mockRejectedValueOnce('raw rejection');
        const service = new EgressService(new AppConfigService({ EGRESS_MODE: 'real' }));

        await expect(
            service.dispatch('https://webhook.site/test/order.network-error', {
                eventType: 'order.network-error',
                data: {},
            }),
        ).rejects.toBe(networkError);
        expect(recordException).toHaveBeenCalledWith(networkError);
        expect(setStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR, message: 'fetch failed' });

        await expect(service.dispatch('https://webhook.site/test/raw-error', { data: {} })).rejects.toBe(
            'raw rejection',
        );
        expect(setStatus).toHaveBeenLastCalledWith({ code: SpanStatusCode.ERROR });
        expect(end).toHaveBeenCalledTimes(2);
    });

    it('ignores untrusted simulation overrides when real egress mode is enabled', async () => {
        const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ status: 202 } as Response);
        const service = new EgressService(
            new AppConfigService({ EGRESS_MODE: 'real', EGRESS_ALLOW_PAYLOAD_SIMULATION: 'true' }),
        );

        await expect(
            service.dispatch('https://webhook.site/test/order.created', {
                data: { simulate: { delayMs: 1, statusCode: 503 } },
            }),
        ).resolves.toEqual(expect.objectContaining({ statusCode: 202 }));
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it.each([500, 503])('throws on destination server failures with status %i', async (statusCode) => {
        const metrics = {
            recordCircuitState: jest.fn(),
            recordCircuitTransition: jest.fn(),
            recordEgress: jest.fn(),
        };
        const service = new EgressService(
            new AppConfigService({ EGRESS_ALLOW_PAYLOAD_SIMULATION: 'true' }),
            metrics as unknown as HookRouteMetricsService,
        );

        await expect(
            service.dispatch('https://example.com/webhooks/order.failed', {
                data: { simulate: { delayMs: 1, statusCode } },
            }),
        ).rejects.toThrow(`Egress destination failed with status ${statusCode}`);
        expect(metrics.recordEgress).toHaveBeenCalledWith(EgressOutcome.FAILURE, statusCode, expect.any(Number));
    });

    it.each([400, 422])('throws on destination client rejections with status %i', async (statusCode) => {
        const service = new EgressService(new AppConfigService({ EGRESS_ALLOW_PAYLOAD_SIMULATION: 'true' }));

        await expect(
            service.dispatch('https://example.com/webhooks/order.rejected', {
                data: { simulate: { delayMs: 1, statusCode } },
            }),
        ).rejects.toThrow(`Egress destination rejected payload with status ${statusCode}`);
    });

    it.each([200, 399])('accepts non-failing boundary status %i', async (statusCode) => {
        const service = new EgressService(new AppConfigService({ EGRESS_ALLOW_PAYLOAD_SIMULATION: 'true' }));

        await expect(
            service.dispatch('https://example.com/webhooks/order.boundary', {
                data: { simulate: { delayMs: 1, statusCode } },
            }),
        ).resolves.toEqual(expect.objectContaining({ statusCode }));
    });

    it('waits for simulated delay and enforces simulated timeout boundary', async () => {
        const service = new EgressService(
            new AppConfigService({ EGRESS_TIMEOUT_MS: '5', EGRESS_ALLOW_PAYLOAD_SIMULATION: 'true' }),
        );

        await expect(
            service.dispatch('https://example.com/webhooks/order.timeout-boundary', {
                data: { simulate: { delayMs: 5 } },
            }),
        ).resolves.toEqual(expect.objectContaining({ statusCode: 200 }));

        await expect(
            service.dispatch('https://example.com/webhooks/order.timeout', {
                data: { simulate: { delayMs: 6 } },
            }),
        ).rejects.toThrow('Egress dispatch timed out after 5ms');
    });

    it('opens circuit after consecutive failures, records CIRCUIT_OPEN short-circuits, and recovers via half_open', async () => {
        const metrics = {
            recordCircuitState: jest.fn(),
            recordCircuitTransition: jest.fn(),
            recordEgress: jest.fn(),
        };
        const logger = { debug: jest.fn(), warn: jest.fn() };
        const service = new EgressService(
            new AppConfigService({
                EGRESS_CIRCUIT_FAILURE_THRESHOLD: '2',
                EGRESS_CIRCUIT_OPEN_MS: '10',
                EGRESS_ALLOW_PAYLOAD_SIMULATION: 'true',
            }),
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );
        const destination = 'https://example.com/webhooks/order.circuit';

        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 503 } } }),
        ).rejects.toThrow('Egress destination failed with status 503');
        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 503 } } }),
        ).rejects.toThrow('Egress destination failed with status 503');

        expect(service.getCircuitSnapshot(destination)).toEqual({
            state: CircuitState.OPEN,
            consecutiveFailures: 2,
            openedUntil: expect.any(String),
        });
        expect(metrics.recordCircuitTransition).toHaveBeenCalledWith(
            destination,
            CircuitState.CLOSED,
            CircuitState.OPEN,
        );
        expect(logger.warn).toHaveBeenCalledWith('Circuit breaker transitioned from closed to open', {
            code_function: 'EgressService.onCircuitTransition',
            destination,
            from: CircuitState.CLOSED,
            to: CircuitState.OPEN,
        });

        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 200 } } }),
        ).rejects.toThrow(`Circuit breaker is open for ${destination}`);
        expect(metrics.recordEgress).toHaveBeenCalledWith(EgressOutcome.CIRCUIT_OPEN, undefined, expect.any(Number));
        expect(logger.warn).toHaveBeenCalledWith('Egress dispatch short-circuited by open circuit breaker', {
            code_function: 'EgressService.dispatch',
            destination,
            outcome: EgressOutcome.CIRCUIT_OPEN,
        });

        await new Promise((resolve) => setTimeout(resolve, 15));

        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 200 } } }),
        ).resolves.toEqual(
            expect.objectContaining({
                circuitState: CircuitState.HALF_OPEN,
                statusCode: 200,
            }),
        );
        expect(service.getCircuitSnapshot(destination).state).toBe(CircuitState.CLOSED);
        expect(metrics.recordCircuitTransition).toHaveBeenCalledWith(
            destination,
            CircuitState.HALF_OPEN,
            CircuitState.CLOSED,
        );
    });
});
