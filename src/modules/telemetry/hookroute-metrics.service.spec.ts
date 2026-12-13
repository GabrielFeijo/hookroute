import { metrics, type ObservableCallback } from '@opentelemetry/api';
import {
    CircuitState,
    ConsumeOutcome,
    DeadLetterReason,
    DeliveryOutcome,
    EgressOutcome,
    IngestionOutcome,
    JobName,
    QueueName,
    SignatureRejectionReason,
} from '../../domain/enums';
import {
    classifyEgressStatus,
    EXPLICIT_DURATION_BUCKETS_MS,
    HookRouteMetricsService,
} from './hookroute-metrics.service';

describe('HookRouteMetricsService', () => {
    const counters = new Map<string, { add: jest.Mock }>();
    const histograms = new Map<string, { record: jest.Mock; options: unknown }>();
    let gaugeCallback: ObservableCallback | undefined;
    const addCallback = jest.fn((cb: ObservableCallback) => {
        gaugeCallback = cb;
    });
    const removeCallback = jest.fn();

    beforeEach(() => {
        counters.clear();
        histograms.clear();
        gaugeCallback = undefined;
        jest.clearAllMocks();

        jest.spyOn(metrics, 'getMeter').mockReturnValue({
            createCounter: jest.fn((name: string) => {
                const counter = { add: jest.fn() };
                counters.set(name, counter);
                return counter;
            }),
            createHistogram: jest.fn((name: string, options: unknown) => {
                const histogram = { record: jest.fn(), options };
                histograms.set(name, histogram);
                return histogram;
            }),
            createObservableGauge: jest.fn(() => ({
                addCallback,
                removeCallback,
            })),
        } as unknown as ReturnType<typeof metrics.getMeter>);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('classifies egress HTTP status classes accurately', () => {
        expect(classifyEgressStatus(EgressOutcome.CIRCUIT_OPEN, 503)).toBe('circuit_open');
        expect(classifyEgressStatus(EgressOutcome.FAILURE, undefined)).toBe('error');
        expect(classifyEgressStatus(EgressOutcome.FAILURE, 500)).toBe('5xx');
        expect(classifyEgressStatus(EgressOutcome.FAILURE, 503)).toBe('5xx');
        expect(classifyEgressStatus(EgressOutcome.FAILURE, 400)).toBe('4xx');
        expect(classifyEgressStatus(EgressOutcome.FAILURE, 429)).toBe('4xx');
        expect(classifyEgressStatus(EgressOutcome.SUCCESS, 200)).toBe('2xx');
        expect(classifyEgressStatus(EgressOutcome.SUCCESS, 299)).toBe('2xx');
        expect(classifyEgressStatus(EgressOutcome.FAILURE, 300)).toBe('other');
        expect(classifyEgressStatus(EgressOutcome.FAILURE, 199)).toBe('other');
    });

    it('creates instruments with explicit millisecond buckets and pre-initializes zero counters', () => {
        const service = new HookRouteMetricsService();

        expect(metrics.getMeter).toHaveBeenCalledWith('hookroute');
        expect(EXPLICIT_DURATION_BUCKETS_MS).toEqual([5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000]);

        for (const name of [
            'http.server.requests',
            'hookroute.event.end_to_end',
            'hookroute.consume',
            'hookroute.egress',
            'hookroute.queue.enqueue.duration',
        ]) {
            expect(histograms.get(name)?.options).toEqual({
                unit: 'ms',
                advice: { explicitBucketBoundaries: EXPLICIT_DURATION_BUCKETS_MS },
            });
        }

        expect(counters.get('hookroute.ingestion.events.total')?.add).toHaveBeenCalledWith(0, {
            result: IngestionOutcome.ACCEPTED,
        });
        expect(counters.get('hookroute.ingestion.events.total')?.add).toHaveBeenCalledWith(0, {
            result: IngestionOutcome.DUPLICATE,
        });
        expect(counters.get('hookroute.ingestion.signature.rejected.total')?.add).toHaveBeenCalledWith(0, {
            reason: SignatureRejectionReason.SIGNATURE_MISMATCH,
        });
        expect(counters.get('hookroute.replay.requests.total')?.add).toHaveBeenCalledWith(0);
        expect(counters.get('hookroute.delivery.attempts.total')?.add).toHaveBeenCalledWith(0, {
            outcome: DeliveryOutcome.DELIVERED,
            attempt: '1',
        });
        expect(counters.get('hookroute.dlq.messages.total')?.add).toHaveBeenCalledWith(0, {
            reason: DeadLetterReason.MAX_ATTEMPTS_EXHAUSTED,
        });
        expect(counters.get('hookroute.logs.events.total')?.add).toHaveBeenCalledWith(0, { level: 'INFO' });
        expect(counters.get('hookroute.logs.events.total')?.add).toHaveBeenCalledWith(0, { level: 'ERROR' });

        service.onModuleDestroy();
        expect(removeCallback).toHaveBeenCalledWith(gaugeCallback);
    });

    it('records counters, clamped histograms, and circuit breaker observable gauge states', () => {
        const service = new HookRouteMetricsService();

        const observe = jest.fn();
        gaugeCallback?.({ observe });
        expect(observe).toHaveBeenCalledWith(0, { destination: 'default' });

        service.ingested(false);
        service.ingested(true);
        expect(counters.get('hookroute.ingestion.events.total')?.add).toHaveBeenCalledWith(1, {
            result: IngestionOutcome.ACCEPTED,
        });
        expect(counters.get('hookroute.ingestion.events.total')?.add).toHaveBeenCalledWith(1, {
            result: IngestionOutcome.DUPLICATE,
        });

        service.signatureRejected(SignatureRejectionReason.MISSING_HEADERS);
        expect(counters.get('hookroute.ingestion.signature.rejected.total')?.add).toHaveBeenCalledWith(1, {
            reason: SignatureRejectionReason.MISSING_HEADERS,
        });

        service.replayRequested();
        expect(counters.get('hookroute.replay.requests.total')?.add).toHaveBeenCalledWith(1);

        service.recordDeliveryAttempt(DeliveryOutcome.DELIVERED);
        service.recordDeliveryAttempt(DeliveryOutcome.RETRY_SCHEDULED, 3);
        expect(counters.get('hookroute.delivery.attempts.total')?.add).toHaveBeenCalledWith(1, {
            outcome: DeliveryOutcome.DELIVERED,
            attempt: '1',
        });
        expect(counters.get('hookroute.delivery.attempts.total')?.add).toHaveBeenCalledWith(1, {
            outcome: DeliveryOutcome.RETRY_SCHEDULED,
            attempt: '3',
        });

        service.recordDeadLetter(DeadLetterReason.MALFORMED_MESSAGE);
        expect(counters.get('hookroute.dlq.messages.total')?.add).toHaveBeenCalledWith(1, {
            reason: DeadLetterReason.MALFORMED_MESSAGE,
        });

        service.recordLogEvent('WARN');
        expect(counters.get('hookroute.logs.events.total')?.add).toHaveBeenCalledWith(1, { level: 'WARN' });

        service.recordCircuitState('https://dest-a.example', CircuitState.HALF_OPEN);
        service.recordCircuitTransition('https://dest-b.example', CircuitState.CLOSED, CircuitState.OPEN);
        expect(counters.get('hookroute.egress.circuit.transitions.total')?.add).toHaveBeenCalledWith(1, {
            destination: 'https://dest-b.example',
            from: CircuitState.CLOSED,
            to: CircuitState.OPEN,
        });

        observe.mockClear();
        gaugeCallback?.({ observe });
        expect(observe).toHaveBeenCalledTimes(2);
        expect(observe).toHaveBeenCalledWith(1, { destination: 'https://dest-a.example' });
        expect(observe).toHaveBeenCalledWith(2, { destination: 'https://dest-b.example' });

        service.recordHttpRequest('POST', '/api/ingestion/webhooks', 202, 14);
        service.recordHttpRequest('GET', '/api/events', 200, -5);
        expect(histograms.get('http.server.requests')?.record).toHaveBeenCalledWith(14, {
            method: 'POST',
            uri: '/api/ingestion/webhooks',
            status: '202',
        });
        expect(histograms.get('http.server.requests')?.record).toHaveBeenCalledWith(0, {
            method: 'GET',
            uri: '/api/events',
            status: '200',
        });

        service.recordQueueEnqueue(QueueName.MAIN, JobName.WEBHOOK_EVENT, 9);
        service.recordQueueEnqueue(QueueName.DEAD_LETTER, JobName.DEAD_LETTER, -1);
        expect(histograms.get('hookroute.queue.enqueue.duration')?.record).toHaveBeenCalledWith(9, {
            queue: QueueName.MAIN,
            job: JobName.WEBHOOK_EVENT,
        });
        expect(histograms.get('hookroute.queue.enqueue.duration')?.record).toHaveBeenCalledWith(0, {
            queue: QueueName.DEAD_LETTER,
            job: JobName.DEAD_LETTER,
        });

        service.recordConsume(ConsumeOutcome.DELIVERED, 52);
        service.recordConsume(ConsumeOutcome.FAILED, -2);
        expect(histograms.get('hookroute.consume')?.record).toHaveBeenCalledWith(52, {
            outcome: ConsumeOutcome.DELIVERED,
        });
        expect(histograms.get('hookroute.consume')?.record).toHaveBeenCalledWith(0, {
            outcome: ConsumeOutcome.FAILED,
        });

        service.recordEndToEnd(DeliveryOutcome.DELIVERED, 120);
        service.recordEndToEnd(DeliveryOutcome.DEAD_LETTERED, -3);
        expect(histograms.get('hookroute.event.end_to_end')?.record).toHaveBeenCalledWith(120, {
            outcome: DeliveryOutcome.DELIVERED,
        });
        expect(histograms.get('hookroute.event.end_to_end')?.record).toHaveBeenCalledWith(0, {
            outcome: DeliveryOutcome.DEAD_LETTERED,
        });

        service.recordEgress(EgressOutcome.SUCCESS, 200, 48);
        service.recordEgress(EgressOutcome.FAILURE, undefined, -4);
        expect(histograms.get('hookroute.egress')?.record).toHaveBeenCalledWith(48, {
            outcome: EgressOutcome.SUCCESS,
            status_code: '200',
            status_class: '2xx',
        });
        expect(histograms.get('hookroute.egress')?.record).toHaveBeenCalledWith(0, {
            outcome: EgressOutcome.FAILURE,
            status_code: 'none',
            status_class: 'error',
        });
    });
});
