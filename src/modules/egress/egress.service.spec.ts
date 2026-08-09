import { Logger } from '@nestjs/common';
import { EgressService } from './egress.service';

describe('EgressService', () => {
    afterEach(() => {
        delete process.env.EGRESS_TIMEOUT_MS;
        delete process.env.EGRESS_SIMULATED_LATENCY_MS;
        delete process.env.EGRESS_CIRCUIT_FAILURE_THRESHOLD;
        delete process.env.EGRESS_CIRCUIT_OPEN_MS;
        delete process.env.EGRESS_MODE;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('dispatches successfully with simulated latency metadata', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        const service = new EgressService();

        await expect(
            service.dispatch('https://example.com/webhooks/order.created', {
                data: { id: 'abc-123', simulate: { delayMs: 1, statusCode: 202 } },
            }),
        ).resolves.toEqual(
            expect.objectContaining({
                dispatched: true,
                destination: 'https://example.com/webhooks/order.created',
                statusCode: 202,
                circuitState: 'closed',
            }),
        );
        expect(loggerSpy).toHaveBeenCalledWith('Dispatching payload to https://example.com/webhooks/order.created');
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

    it('posts to the real destination when real egress mode is enabled', async () => {
        process.env.EGRESS_MODE = 'real';
        jest.spyOn(global, 'fetch').mockResolvedValue({ status: 202 } as Response);
        const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
        const service = new EgressService();
        const payload = { eventType: 'order.created', data: { id: 'abc-123' } };

        await expect(service.dispatch('https://webhook.site/test/order.created', payload)).resolves.toEqual(
            expect.objectContaining({
                dispatched: true,
                destination: 'https://webhook.site/test/order.created',
                statusCode: 202,
            }),
        );
        expect(global.fetch).toHaveBeenCalledWith(
            'https://webhook.site/test/order.created',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify(payload),
                headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
            }),
        );
        expect(global.fetch).toHaveBeenCalledWith(
            'https://webhook.site/test/order.created',
            expect.objectContaining({
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'User-Agent': 'HookRoute/0.1.0',
                },
            }),
        );
        expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
    });

    it('aborts real egress requests when the configured timeout expires', async () => {
        process.env.EGRESS_MODE = 'real';
        process.env.EGRESS_TIMEOUT_MS = '10';
        jest.useFakeTimers();
        let fetchSignal: AbortSignal | undefined;
        jest.spyOn(global, 'fetch').mockImplementation((_destination, init) => {
            fetchSignal = init?.signal as AbortSignal | undefined;

            return new Promise((_resolve, reject) => {
                fetchSignal?.addEventListener('abort', () => {
                    const error = new Error('The operation was aborted.');
                    error.name = 'AbortError';
                    reject(error);
                });
            });
        });
        const service = new EgressService();
        const dispatch = service.dispatch('https://webhook.site/test/order.timeout', {
            eventType: 'order.timeout',
            data: { id: 'abc-123' },
        });
        const outcome = dispatch.then(
            (value) => ({ status: 'fulfilled' as const, value }),
            (reason: unknown) => ({ status: 'rejected' as const, reason }),
        );

        await Promise.resolve();
        expect(fetchSignal?.aborted).toBe(false);
        await jest.advanceTimersByTimeAsync(9);
        expect(fetchSignal?.aborted).toBe(false);
        await jest.advanceTimersByTimeAsync(1);

        await expect(outcome).resolves.toEqual({
            status: 'rejected',
            reason: expect.objectContaining({ message: 'Egress dispatch timed out after 10ms' }),
        });
        expect(fetchSignal?.aborted).toBe(true);
    });

    it('rethrows non-timeout real egress failures without rewriting the error', async () => {
        process.env.EGRESS_MODE = 'real';
        const networkError = new TypeError('fetch failed');
        jest.spyOn(global, 'fetch').mockRejectedValue(networkError);
        const service = new EgressService();

        await expect(
            service.dispatch('https://webhook.site/test/order.network-error', {
                eventType: 'order.network-error',
                data: { id: 'abc-123' },
            }),
        ).rejects.toBe(networkError);
    });

    it('ignores untrusted simulation overrides when real egress mode is enabled', async () => {
        process.env.EGRESS_MODE = 'real';
        const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ status: 202 } as Response);
        const service = new EgressService();

        await expect(
            service.dispatch('https://webhook.site/test/order.created', {
                data: { simulate: { delayMs: 1, statusCode: 204 } },
            }),
        ).resolves.toEqual(expect.objectContaining({ statusCode: 202 }));
        expect(fetchSpy).toHaveBeenCalledWith(
            'https://webhook.site/test/order.created',
            expect.objectContaining({ method: 'POST' }),
        );
    });

    it.each([500, 503])('throws on destination server failures with status %i', async (statusCode) => {
        const service = new EgressService();

        await expect(
            service.dispatch('https://example.com/webhooks/order.failed', {
                data: { simulate: { delayMs: 1, statusCode } },
            }),
        ).rejects.toThrow(`Egress destination failed with status ${statusCode}`);
    });

    it.each([400, 422])('throws on destination client rejections with status %i', async (statusCode) => {
        const service = new EgressService();

        await expect(
            service.dispatch('https://example.com/webhooks/order.rejected', {
                data: { simulate: { delayMs: 1, statusCode } },
            }),
        ).rejects.toThrow(`Egress destination rejected payload with status ${statusCode}`);
    });

    it.each([200, 399])('accepts non-failing boundary status %i', async (statusCode) => {
        const service = new EgressService();

        await expect(
            service.dispatch('https://example.com/webhooks/order.boundary', {
                data: { simulate: { delayMs: 1, statusCode } },
            }),
        ).resolves.toEqual(expect.objectContaining({ statusCode }));
    });

    it('uses the configured default latency when simulation delay is absent', async () => {
        process.env.EGRESS_SIMULATED_LATENCY_MS = '25';
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        const service = new EgressService();
        const dispatch = service.dispatch('https://example.com/webhooks/default-latency', { data: {} });

        await jest.advanceTimersByTimeAsync(24);
        let settled = false;
        dispatch.then(() => {
            settled = true;
        });
        await Promise.resolve();
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(1);

        await expect(dispatch).resolves.toEqual(expect.objectContaining({ durationMs: 25 }));
    });

    it('ignores non-numeric simulated delay instead of timing out', async () => {
        process.env.EGRESS_SIMULATED_LATENCY_MS = '1';
        process.env.EGRESS_TIMEOUT_MS = '5';
        const service = new EgressService();

        await expect(
            service.dispatch('https://example.com/webhooks/string-delay', {
                data: { simulate: { delayMs: '1000', statusCode: 200 } },
            }),
        ).resolves.toEqual(expect.objectContaining({ statusCode: 200 }));
    });

    it('waits for the simulated delay and reports elapsed duration', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        const service = new EgressService();
        const dispatch = service.dispatch('https://example.com/webhooks/timed', {
            data: { simulate: { delayMs: 50, statusCode: 200 } },
        });
        let settled = false;
        dispatch.then(() => {
            settled = true;
        });

        await Promise.resolve();
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(49);
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(1);

        await expect(dispatch).resolves.toEqual(
            expect.objectContaining({
                attemptedAt: '2026-07-18T00:00:01.000Z',
                durationMs: 50,
            }),
        );
    });

    it('throws when simulated latency exceeds the timeout but accepts the exact timeout boundary', async () => {
        process.env.EGRESS_TIMEOUT_MS = '5';
        const service = new EgressService();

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

    it('opens the circuit after consecutive failures and blocks new attempts', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        process.env.EGRESS_CIRCUIT_FAILURE_THRESHOLD = '2';
        process.env.EGRESS_CIRCUIT_OPEN_MS = '1000';
        const service = new EgressService();
        const destination = 'https://example.com/webhooks/order.failed';

        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 503 } } }),
        ).rejects.toThrow('Egress destination failed with status 503');
        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 503 } } }),
        ).rejects.toThrow('Egress destination failed with status 503');

        const snapshot = service.getCircuitSnapshot(destination);
        expect(snapshot.state).toBe('open');
        expect(snapshot.consecutiveFailures).toBe(2);
        expect(snapshot.openedUntil).toEqual(expect.any(String));
        expect(loggerSpy).toHaveBeenCalledWith(`Circuit breaker opened for ${destination}`);
        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 200 } } }),
        ).rejects.toThrow('Circuit breaker is open');
    });

    it('keeps the circuit closed until the configured threshold is reached', async () => {
        process.env.EGRESS_CIRCUIT_FAILURE_THRESHOLD = '2';
        const service = new EgressService();
        const destination = 'https://example.com/webhooks/order.one-failure';

        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 503 } } }),
        ).rejects.toThrow('Egress destination failed with status 503');

        expect(service.getCircuitSnapshot(destination)).toEqual({
            state: 'closed',
            consecutiveFailures: 1,
            openedUntil: null,
        });
    });

    it('moves to half_open when the open window expires exactly now', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        process.env.EGRESS_CIRCUIT_FAILURE_THRESHOLD = '1';
        process.env.EGRESS_CIRCUIT_OPEN_MS = '0';
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        const service = new EgressService();
        const destination = 'https://example.com/webhooks/order.instant-recovery';

        const failedDispatch = service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 503 } } });
        const failedOutcome = failedDispatch.then(
            (value) => ({ status: 'fulfilled' as const, value }),
            (reason: unknown) => ({ status: 'rejected' as const, reason }),
        );
        await jest.advanceTimersByTimeAsync(1);
        await expect(failedOutcome).resolves.toEqual({
            status: 'rejected',
            reason: expect.objectContaining({ message: 'Egress destination failed with status 503' }),
        });
        expect(service.getCircuitSnapshot(destination)).toEqual({
            state: 'half_open',
            consecutiveFailures: 1,
            openedUntil: null,
        });
        expect(loggerSpy).toHaveBeenCalledWith(`Circuit breaker moved to half_open for ${destination}`);

        const recoveredDispatch = service.dispatch(destination, {
            data: { simulate: { delayMs: 1, statusCode: 200 } },
        });
        await jest.advanceTimersByTimeAsync(1);
        await expect(recoveredDispatch).resolves.toEqual(expect.objectContaining({ circuitState: 'half_open' }));
    });

    it('moves to half_open after the open window and closes after a successful attempt', async () => {
        process.env.EGRESS_CIRCUIT_FAILURE_THRESHOLD = '1';
        process.env.EGRESS_CIRCUIT_OPEN_MS = '5';
        const service = new EgressService();
        const destination = 'https://example.com/webhooks/order.recovered';

        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 503 } } }),
        ).rejects.toThrow('Egress destination failed with status 503');

        await new Promise((resolve) => setTimeout(resolve, 10));

        await expect(
            service.dispatch(destination, { data: { simulate: { delayMs: 1, statusCode: 200 } } }),
        ).resolves.toEqual(
            expect.objectContaining({
                circuitState: 'half_open',
                statusCode: 200,
            }),
        );
        expect(service.getCircuitSnapshot(destination)).toEqual({
            state: 'closed',
            consecutiveFailures: 0,
            openedUntil: null,
        });
    });
});
