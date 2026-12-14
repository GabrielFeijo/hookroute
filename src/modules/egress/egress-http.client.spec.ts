import { EgressHttpClient } from './egress-http.client';

describe('EgressHttpClient', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('sends JSON POST with redirect:error SSRF protection and optional idempotency, correlation, and trace headers', async () => {
        const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ status: 202 } as Response);
        const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
        const client = new EgressHttpClient(3000);

        const status = await client.postJson(
            'https://webhook.site/test',
            { eventType: 'order.created' },
            {
                idempotencyKey: 'idem-1',
                correlationId: 'corr-1',
                traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
            },
        );

        expect(status).toBe(202);
        expect(fetchSpy).toHaveBeenCalledWith(
            'https://webhook.site/test',
            expect.objectContaining({
                method: 'POST',
                redirect: 'error',
                body: JSON.stringify({ eventType: 'order.created' }),
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'User-Agent': 'HookRoute/0.1.0',
                    'Idempotency-Key': 'idem-1',
                    'X-Correlation-ID': 'corr-1',
                    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                },
            }),
        );
        expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

        await client.postJson('https://webhook.site/minimal', { ok: true });
        expect(fetchSpy).toHaveBeenLastCalledWith(
            'https://webhook.site/minimal',
            expect.objectContaining({
                redirect: 'error',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'User-Agent': 'HookRoute/0.1.0',
                },
            }),
        );
    });

    it('aborts timed out requests with a descriptive timeout error and rethrows non-abort failures', async () => {
        jest.useFakeTimers();
        let fetchSignal: AbortSignal | undefined;
        jest.spyOn(global, 'fetch').mockImplementationOnce((_url, init) => {
            fetchSignal = init?.signal as AbortSignal | undefined;
            return new Promise((_resolve, reject) => {
                fetchSignal?.addEventListener('abort', () => {
                    const err = new Error('Aborted');
                    err.name = 'AbortError';
                    reject(err);
                });
            });
        });

        const client = new EgressHttpClient(10);
        const promise = client.postJson('https://webhook.site/slow', {}).then(
            (v) => ({ ok: true as const, v }),
            (e: unknown) => ({ ok: false as const, e }),
        );

        await jest.advanceTimersByTimeAsync(9);
        expect(fetchSignal?.aborted).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        expect(fetchSignal?.aborted).toBe(true);
        await expect(promise).resolves.toEqual({
            ok: false,
            e: expect.objectContaining({ message: 'Egress dispatch timed out after 10ms' }),
        });

        jest.useRealTimers();
        const redirectErr = new TypeError('redirect mode is set to error');
        jest.spyOn(global, 'fetch').mockRejectedValueOnce(redirectErr);
        await expect(client.postJson('https://webhook.site/redirect', {})).rejects.toBe(redirectErr);
    });
});
