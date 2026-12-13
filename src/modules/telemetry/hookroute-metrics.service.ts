import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
    type Counter,
    type Histogram,
    metrics,
    type ObservableCallback,
    type ObservableGauge,
    type ObservableResult,
} from '@opentelemetry/api';
import {
    CircuitState,
    type ConsumeOutcome,
    circuitStateGaugeValue,
    DeadLetterReason,
    DeliveryOutcome,
    EgressOutcome,
    IngestionOutcome,
    type JobName,
    type QueueName,
    SignatureRejectionReason,
} from '../../domain/enums';

export type LogSeverityLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

export const EXPLICIT_DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000];

const LOG_LEVELS: LogSeverityLevel[] = ['INFO', 'WARN', 'ERROR', 'DEBUG'];

export function classifyEgressStatus(outcome: EgressOutcome, statusCode?: number): string {
    if (outcome === EgressOutcome.CIRCUIT_OPEN) {
        return 'circuit_open';
    }

    if (statusCode === undefined) {
        return 'error';
    }

    if (statusCode >= 500) {
        return '5xx';
    }

    if (statusCode >= 400) {
        return '4xx';
    }

    if (statusCode >= 200 && statusCode < 300) {
        return '2xx';
    }

    return 'other';
}

@Injectable()
export class HookRouteMetricsService implements OnModuleDestroy {
    private readonly ingestionEvents: Counter;
    private readonly signatureRejectedCounter: Counter;
    private readonly replayRequests: Counter;
    private readonly deliveryAttempts: Counter;
    private readonly dlqMessages: Counter;
    private readonly circuitTransitions: Counter;
    private readonly logEvents: Counter;
    private readonly httpServerRequests: Histogram;
    private readonly endToEndDuration: Histogram;
    private readonly consumeDuration: Histogram;
    private readonly egressDuration: Histogram;
    private readonly queueEnqueueDuration: Histogram;
    private readonly circuitStateGauge: ObservableGauge;
    private readonly circuitStates = new Map<string, CircuitState>();
    private readonly observeCircuitStates: ObservableCallback;

    constructor() {
        const meter = metrics.getMeter('hookroute');
        const histogramOptions = {
            unit: 'ms',
            advice: {
                explicitBucketBoundaries: EXPLICIT_DURATION_BUCKETS_MS,
            },
        };

        this.ingestionEvents = meter.createCounter('hookroute.ingestion.events.total');
        this.signatureRejectedCounter = meter.createCounter('hookroute.ingestion.signature.rejected.total');
        this.replayRequests = meter.createCounter('hookroute.replay.requests.total');
        this.deliveryAttempts = meter.createCounter('hookroute.delivery.attempts.total');
        this.dlqMessages = meter.createCounter('hookroute.dlq.messages.total');
        this.circuitTransitions = meter.createCounter('hookroute.egress.circuit.transitions.total');
        this.logEvents = meter.createCounter('hookroute.logs.events.total');

        this.httpServerRequests = meter.createHistogram('http.server.requests', histogramOptions);
        this.endToEndDuration = meter.createHistogram('hookroute.event.end_to_end', histogramOptions);
        this.consumeDuration = meter.createHistogram('hookroute.consume', histogramOptions);
        this.egressDuration = meter.createHistogram('hookroute.egress', histogramOptions);
        this.queueEnqueueDuration = meter.createHistogram('hookroute.queue.enqueue.duration', histogramOptions);

        this.circuitStateGauge = meter.createObservableGauge('hookroute.egress.circuit.state');
        this.observeCircuitStates = (result: ObservableResult) => {
            if (this.circuitStates.size === 0) {
                result.observe(0, { destination: 'default' });
                return;
            }

            for (const [destination, state] of this.circuitStates.entries()) {
                result.observe(circuitStateGaugeValue(state), { destination });
            }
        };
        this.circuitStateGauge.addCallback(this.observeCircuitStates);

        this.preinitializeCounters();
    }

    onModuleDestroy() {
        this.circuitStateGauge.removeCallback(this.observeCircuitStates);
    }

    ingested(duplicate: boolean) {
        this.ingestionEvents.add(1, {
            result: duplicate ? IngestionOutcome.DUPLICATE : IngestionOutcome.ACCEPTED,
        });
    }

    signatureRejected(reason: SignatureRejectionReason) {
        this.signatureRejectedCounter.add(1, { reason });
    }

    replayRequested() {
        this.replayRequests.add(1);
    }

    recordDeliveryAttempt(outcome: DeliveryOutcome, attempt = 1) {
        this.deliveryAttempts.add(1, {
            outcome,
            attempt: String(attempt),
        });
    }

    recordDeadLetter(reason: DeadLetterReason) {
        this.dlqMessages.add(1, { reason });
    }

    recordCircuitState(destination: string, state: CircuitState) {
        this.circuitStates.set(destination, state);
    }

    recordCircuitTransition(destination: string, from: CircuitState, to: CircuitState) {
        this.circuitStates.set(destination, to);
        this.circuitTransitions.add(1, { destination, from, to });
    }

    recordLogEvent(level: LogSeverityLevel) {
        this.logEvents.add(1, { level });
    }

    recordHttpRequest(method: string, uri: string, statusCode: number, durationMs: number) {
        this.httpServerRequests.record(Math.max(0, durationMs), {
            method,
            uri,
            status: String(statusCode),
        });
    }

    recordQueueEnqueue(queue: QueueName, job: JobName, durationMs: number) {
        this.queueEnqueueDuration.record(Math.max(0, durationMs), {
            queue,
            job,
        });
    }

    recordConsume(outcome: ConsumeOutcome, durationMs: number) {
        this.consumeDuration.record(Math.max(0, durationMs), { outcome });
    }

    recordEndToEnd(outcome: DeliveryOutcome, durationMs: number) {
        this.endToEndDuration.record(Math.max(0, durationMs), { outcome });
    }

    recordEgress(outcome: EgressOutcome, statusCode: number | undefined, durationMs: number) {
        this.egressDuration.record(Math.max(0, durationMs), {
            outcome,
            status_code: statusCode === undefined ? 'none' : String(statusCode),
            status_class: classifyEgressStatus(outcome, statusCode),
        });
    }

    private preinitializeCounters() {
        for (const result of Object.values(IngestionOutcome)) {
            this.ingestionEvents.add(0, { result });
        }

        for (const reason of Object.values(SignatureRejectionReason)) {
            this.signatureRejectedCounter.add(0, { reason });
        }

        this.replayRequests.add(0);

        for (const outcome of Object.values(DeliveryOutcome)) {
            this.deliveryAttempts.add(0, { outcome, attempt: '1' });
        }

        for (const reason of Object.values(DeadLetterReason)) {
            this.dlqMessages.add(0, { reason });
        }

        for (const level of LOG_LEVELS) {
            this.logEvents.add(0, { level });
        }
    }
}
