export type OutboundDispatchHeaders = {
    idempotencyKey?: string;
    correlationId?: string;
    traceparent?: string;
};

export class EgressHttpClient {
    constructor(private readonly timeoutMs: number) {}

    async postJson(destination: string, payload: unknown, metadata: OutboundDispatchHeaders = {}): Promise<number> {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'HookRoute/0.1.0',
            ...(metadata.idempotencyKey ? { 'Idempotency-Key': metadata.idempotencyKey } : {}),
            ...(metadata.correlationId ? { 'X-Correlation-ID': metadata.correlationId } : {}),
            ...(metadata.traceparent ? { traceparent: metadata.traceparent } : {}),
        };

        try {
            const response = await fetch(destination, {
                method: 'POST',
                headers,
                body: JSON.stringify(payload),
                redirect: 'error',
                signal: controller.signal,
            });

            return response.status;
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                throw new Error(`Egress dispatch timed out after ${this.timeoutMs}ms`);
            }

            throw error;
        } finally {
            clearTimeout(timeout);
        }
    }
}
