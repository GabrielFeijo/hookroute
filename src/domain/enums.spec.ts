import {
    CircuitState,
    ConsumeOutcome,
    circuitStateGaugeValue,
    DeadLetterReason,
    DeliveryOutcome,
    EgressMode,
    EgressOutcome,
    HealthStatus,
    IngestionOutcome,
    JobName,
    QueueName,
    SignatureRejectionReason,
    WebhookEventStatus,
} from './enums';

describe('domain enums', () => {
    it('exposes stable wire values for webhook event lifecycle statuses', () => {
        expect(Object.values(WebhookEventStatus)).toEqual([
            'received',
            'queued',
            'processing',
            'delivered',
            'failed',
            'dead_lettered',
        ]);
    });

    it('maps circuit states to ordered severity gauge values', () => {
        expect(CircuitState.CLOSED).toBe('closed');
        expect(CircuitState.HALF_OPEN).toBe('half_open');
        expect(CircuitState.OPEN).toBe('open');
        expect(circuitStateGaugeValue(CircuitState.CLOSED)).toBe(0);
        expect(circuitStateGaugeValue(CircuitState.HALF_OPEN)).toBe(1);
        expect(circuitStateGaugeValue(CircuitState.OPEN)).toBe(2);
    });

    it('exposes egress mode, health status, queue and job identifiers', () => {
        expect(Object.values(EgressMode)).toEqual(['simulated', 'real']);
        expect(Object.values(HealthStatus)).toEqual(['ok', 'degraded', 'up', 'down']);
        expect(QueueName.MAIN).toBe('webhook-events');
        expect(QueueName.DEAD_LETTER).toBe('webhook-events-dlq');
        expect(JobName.WEBHOOK_EVENT).toBe('webhook-event');
        expect(JobName.DEAD_LETTER).toBe('dead-letter-job');
    });

    it('exposes bounded telemetry tag enums', () => {
        expect(Object.values(IngestionOutcome)).toEqual(['accepted', 'duplicate']);
        expect(Object.values(DeliveryOutcome)).toEqual(['delivered', 'retry_scheduled', 'dead_lettered', 'superseded']);
        expect(Object.values(SignatureRejectionReason)).toEqual([
            'missing_headers',
            'malformed_timestamp',
            'timestamp_out_of_tolerance',
            'signature_mismatch',
        ]);
        expect(Object.values(DeadLetterReason)).toEqual(['max_attempts_exhausted', 'malformed_message']);
        expect(Object.values(EgressOutcome)).toEqual(['unknown', 'success', 'failure', 'circuit_open']);
        expect(Object.values(ConsumeOutcome)).toEqual(['unknown', 'delivered', 'failed', 'ignored', 'error']);
    });
});
