export enum WebhookEventStatus {
    RECEIVED = 'received',
    QUEUED = 'queued',
    PROCESSING = 'processing',
    DELIVERED = 'delivered',
    FAILED = 'failed',
    DEAD_LETTERED = 'dead_lettered',
}

export enum CircuitState {
    CLOSED = 'closed',
    HALF_OPEN = 'half_open',
    OPEN = 'open',
}

export function circuitStateGaugeValue(state: CircuitState): number {
    if (state === CircuitState.OPEN) {
        return 2;
    }

    if (state === CircuitState.HALF_OPEN) {
        return 1;
    }

    return 0;
}

export enum EgressMode {
    SIMULATED = 'simulated',
    REAL = 'real',
}

export enum HealthStatus {
    OK = 'ok',
    DEGRADED = 'degraded',
    UP = 'up',
    DOWN = 'down',
}

export enum QueueName {
    MAIN = 'webhook-events',
    DEAD_LETTER = 'webhook-events-dlq',
}

export enum JobName {
    WEBHOOK_EVENT = 'webhook-event',
    DEAD_LETTER = 'dead-letter-job',
}

export enum IngestionOutcome {
    ACCEPTED = 'accepted',
    DUPLICATE = 'duplicate',
}

export enum DeliveryOutcome {
    DELIVERED = 'delivered',
    RETRY_SCHEDULED = 'retry_scheduled',
    DEAD_LETTERED = 'dead_lettered',
    SUPERSEDED = 'superseded',
}

export enum SignatureRejectionReason {
    MISSING_HEADERS = 'missing_headers',
    MALFORMED_TIMESTAMP = 'malformed_timestamp',
    TIMESTAMP_OUT_OF_TOLERANCE = 'timestamp_out_of_tolerance',
    SIGNATURE_MISMATCH = 'signature_mismatch',
}

export enum DeadLetterReason {
    MAX_ATTEMPTS_EXHAUSTED = 'max_attempts_exhausted',
    MALFORMED_MESSAGE = 'malformed_message',
}

export enum EgressOutcome {
    UNKNOWN = 'unknown',
    SUCCESS = 'success',
    FAILURE = 'failure',
    CIRCUIT_OPEN = 'circuit_open',
}

export enum ConsumeOutcome {
    UNKNOWN = 'unknown',
    DELIVERED = 'delivered',
    FAILED = 'failed',
    IGNORED = 'ignored',
    ERROR = 'error',
}
