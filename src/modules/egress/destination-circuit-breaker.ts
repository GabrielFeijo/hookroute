import { CircuitState } from '../../domain/enums';

export type CircuitBreakerSnapshot = {
    state: CircuitState;
    consecutiveFailures: number;
    openedUntil: string | null;
};

type CircuitRecord = {
    state: CircuitState;
    consecutiveFailures: number;
    openedUntil: number;
};

export type CircuitTransitionCallbacks = {
    onStateObserved?: (destination: string, state: CircuitState) => void;
    onTransition?: (destination: string, from: CircuitState, to: CircuitState) => void;
};

export class CircuitOpenError extends Error {
    constructor(readonly destination: string) {
        super(`Circuit breaker is open for ${destination}`);
        this.name = 'CircuitOpenError';
    }
}

export class DestinationCircuitBreaker {
    private readonly circuits = new Map<string, CircuitRecord>();

    constructor(
        private readonly failureThreshold: number,
        private readonly openDurationMs: number,
        private readonly callbacks: CircuitTransitionCallbacks = {},
    ) {}

    assertPermitted(destination: string): CircuitState {
        const record = this.getOrCreate(destination);
        const state = this.resolveState(destination, record);
        this.callbacks.onStateObserved?.(destination, state);

        if (state === CircuitState.OPEN) {
            throw new CircuitOpenError(destination);
        }

        return state;
    }

    recordSuccess(destination: string): void {
        const record = this.getOrCreate(destination);
        const previous = record.state;
        record.state = CircuitState.CLOSED;
        record.consecutiveFailures = 0;
        record.openedUntil = 0;

        if (previous !== CircuitState.CLOSED) {
            this.callbacks.onTransition?.(destination, previous, CircuitState.CLOSED);
        } else {
            this.callbacks.onStateObserved?.(destination, CircuitState.CLOSED);
        }
    }

    recordFailure(destination: string): void {
        const record = this.getOrCreate(destination);
        const previous = record.state;
        record.consecutiveFailures += 1;

        if (previous === CircuitState.HALF_OPEN || record.consecutiveFailures >= this.failureThreshold) {
            record.state = CircuitState.OPEN;
            record.openedUntil = Date.now() + this.openDurationMs;
            if (previous !== CircuitState.OPEN) {
                this.callbacks.onTransition?.(destination, previous, CircuitState.OPEN);
            }
            return;
        }

        this.callbacks.onStateObserved?.(destination, record.state);
    }

    getSnapshot(destination: string): CircuitBreakerSnapshot {
        const record = this.getOrCreate(destination);
        const state = this.resolveState(destination, record);

        return {
            state,
            consecutiveFailures: record.consecutiveFailures,
            openedUntil: record.openedUntil > Date.now() ? new Date(record.openedUntil).toISOString() : null,
        };
    }

    private getOrCreate(destination: string): CircuitRecord {
        const existing = this.circuits.get(destination);
        if (existing) {
            return existing;
        }

        const created: CircuitRecord = {
            state: CircuitState.CLOSED,
            consecutiveFailures: 0,
            openedUntil: 0,
        };
        this.circuits.set(destination, created);
        this.callbacks.onStateObserved?.(destination, CircuitState.CLOSED);

        return created;
    }

    private resolveState(destination: string, record: CircuitRecord): CircuitState {
        if (record.state === CircuitState.OPEN && record.openedUntil <= Date.now()) {
            record.state = CircuitState.HALF_OPEN;
            this.callbacks.onTransition?.(destination, CircuitState.OPEN, CircuitState.HALF_OPEN);
        }

        return record.state;
    }
}
