import { Injectable, Logger } from '@nestjs/common';

export type CircuitBreakerState = 'closed' | 'open' | 'half_open';

export type EgressDispatchResult = {
    dispatched: true;
    destination: string;
    statusCode: number;
    durationMs: number;
    attemptedAt: string;
    circuitState: CircuitBreakerState;
};

export type EgressSimulationOptions = {
    statusCode?: number;
    delayMs?: number;
};

export type CircuitBreakerSnapshot = {
    state: CircuitBreakerState;
    consecutiveFailures: number;
    openedUntil: string | null;
};

type CircuitBreakerRecord = {
    state: CircuitBreakerState;
    consecutiveFailures: number;
    openedUntil: number;
};

@Injectable()
export class EgressService {
    private readonly logger = new Logger(EgressService.name);
    private readonly defaultTimeoutMs = Number(process.env.EGRESS_TIMEOUT_MS ?? 3000);
    private readonly defaultLatencyMs = Number(process.env.EGRESS_SIMULATED_LATENCY_MS ?? 50);
    private readonly circuitFailureThreshold = Number(process.env.EGRESS_CIRCUIT_FAILURE_THRESHOLD ?? 3);
    private readonly circuitOpenMs = Number(process.env.EGRESS_CIRCUIT_OPEN_MS ?? 30000);
    private readonly realMode = process.env.EGRESS_MODE === 'real';
    private readonly circuits = new Map<string, CircuitBreakerRecord>();

    async dispatch(destination: string, payload: unknown): Promise<EgressDispatchResult> {
        const startedAt = Date.now();
        const attemptedAt = new Date().toISOString();
        const circuit = this.getCircuit(destination);
        const circuitState = this.resolveCircuitState(destination, circuit);

        if (circuitState === 'open') {
            throw new Error(`Circuit breaker is open for ${destination}`);
        }

        const simulation = this.getSimulationOptions(payload);

        this.logger.log(`Dispatching payload to ${destination}`);

        try {
            const statusCode = await this.dispatchPayload(destination, payload, simulation);
            this.assertSuccessfulStatus(statusCode);
            this.recordSuccess(destination);

            return {
                dispatched: true,
                destination,
                statusCode,
                durationMs: Date.now() - startedAt,
                attemptedAt,
                circuitState,
            };
        } catch (error) {
            this.recordFailure(destination);
            throw error;
        }
    }

    getCircuitSnapshot(destination: string): CircuitBreakerSnapshot {
        const circuit = this.getCircuit(destination);
        const state = this.resolveCircuitState(destination, circuit);

        return {
            state,
            consecutiveFailures: circuit.consecutiveFailures,
            openedUntil: circuit.openedUntil > Date.now() ? new Date(circuit.openedUntil).toISOString() : null,
        };
    }

    private async dispatchPayload(destination: string, payload: unknown, simulation: EgressSimulationOptions) {
        if (this.realMode) {
            return this.dispatchHttp(destination, payload);
        }

        const statusCode = simulation.statusCode ?? 200;
        const delayMs = simulation.delayMs ?? this.defaultLatencyMs;
        await this.waitForDispatch(delayMs, this.defaultTimeoutMs);

        return statusCode;
    }

    private async dispatchHttp(destination: string, payload: unknown) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.defaultTimeoutMs);

        try {
            const response = await fetch(destination, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'User-Agent': 'HookRoute/0.1.0',
                },
                body: JSON.stringify(payload),
                signal: controller.signal,
            });

            return response.status;
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                throw new Error(`Egress dispatch timed out after ${this.defaultTimeoutMs}ms`);
            }

            throw error;
        } finally {
            clearTimeout(timeout);
        }
    }

    private assertSuccessfulStatus(statusCode: number) {
        if (statusCode >= 500) {
            throw new Error(`Egress destination failed with status ${statusCode}`);
        }

        if (statusCode >= 400) {
            throw new Error(`Egress destination rejected payload with status ${statusCode}`);
        }
    }

    private getCircuit(destination: string) {
        const circuit = this.circuits.get(destination);
        if (circuit) {
            return circuit;
        }

        const nextCircuit: CircuitBreakerRecord = {
            state: 'closed',
            consecutiveFailures: 0,
            openedUntil: 0,
        };
        this.circuits.set(destination, nextCircuit);

        return nextCircuit;
    }

    private resolveCircuitState(destination: string, circuit: CircuitBreakerRecord) {
        if (circuit.state === 'open' && circuit.openedUntil <= Date.now()) {
            circuit.state = 'half_open';
            this.logger.warn(`Circuit breaker moved to half_open for ${destination}`);
        }

        return circuit.state;
    }

    private recordSuccess(destination: string) {
        const circuit = this.getCircuit(destination);
        circuit.state = 'closed';
        circuit.consecutiveFailures = 0;
        circuit.openedUntil = 0;
    }

    private recordFailure(destination: string) {
        const circuit = this.getCircuit(destination);
        circuit.consecutiveFailures += 1;

        if (circuit.consecutiveFailures >= this.circuitFailureThreshold) {
            circuit.state = 'open';
            circuit.openedUntil = Date.now() + this.circuitOpenMs;
            this.logger.warn(`Circuit breaker opened for ${destination}`);
        }
    }

    private async waitForDispatch(delayMs: number, timeoutMs: number) {
        if (delayMs > timeoutMs) {
            await this.sleep(timeoutMs);
            throw new Error(`Egress dispatch timed out after ${timeoutMs}ms`);
        }

        await this.sleep(delayMs);
    }

    private sleep(delayMs: number) {
        return new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    private getSimulationOptions(payload: unknown): EgressSimulationOptions {
        const simulation = (
            payload as { data?: { simulate?: { statusCode?: unknown; delayMs?: unknown } | null } } | null
        )?.data?.simulate;

        return {
            statusCode: typeof simulation?.statusCode === 'number' ? simulation.statusCode : undefined,
            delayMs: typeof simulation?.delayMs === 'number' ? simulation.delayMs : undefined,
        };
    }
}
