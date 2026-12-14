import { BadRequestException, Injectable, InternalServerErrorException, Optional } from '@nestjs/common';
import { context as otelContext, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { getLogContext, updateLogContext } from '../../common/context/request-context';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { IngestionOutcome, JobName, QueueName } from '../../domain/enums';
import { EventAuditService, type WebhookAuditPayload } from '../events/event-audit.service';
import { QueueService } from '../queue/queue.service';
import { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';

@Injectable()
export class IngestionService {
    constructor(
        private readonly queueService: QueueService,
        private readonly eventAuditService: EventAuditService,
        @Optional() private readonly metrics?: HookRouteMetricsService,
        @Optional() private readonly logger?: StructuredLogger,
    ) {}

    async ingest(payload: unknown, correlationId?: string) {
        const resolvedCorrelationId = correlationId ?? getLogContext().correlationId;
        const normalizedPayload = this.normalizePayload(payload, resolvedCorrelationId);
        const recordResult = await this.eventAuditService.recordReceived(normalizedPayload);
        const auditEvent = recordResult.event;

        updateLogContext({
            eventId: auditEvent.id,
            ...(auditEvent.jobId ? { jobId: auditEvent.jobId } : {}),
        });

        if (!recordResult.created && auditEvent.jobId) {
            this.metrics?.ingested(true);
            this.logger?.info('Duplicate webhook ignored via idempotency key', {
                code_function: 'IngestionService.ingest',
                outcome: IngestionOutcome.DUPLICATE,
                eventType: auditEvent.eventType,
            });

            return {
                accepted: true,
                duplicate: true,
                statusCode: 202,
                message: 'Payload already received. Returning existing event without queuing a duplicate job.',
                jobId: auditEvent.jobId,
                eventId: auditEvent.id,
                payload: auditEvent.payload,
            };
        }

        const auditPayload = recordResult.created
            ? normalizedPayload
            : this.normalizeStoredPayload(auditEvent.payload, resolvedCorrelationId);

        const tracer = trace.getTracer('hookroute');
        return tracer.startActiveSpan(
            'enqueue webhook-event',
            {
                kind: SpanKind.PRODUCER,
                attributes: {
                    'messaging.system': 'bullmq',
                    'messaging.destination.name': QueueName.MAIN,
                    'messaging.operation.name': 'enqueue',
                    'peer.service': 'hookroute-worker',
                    'hookroute.event.id': auditEvent.id,
                    'hookroute.event.type': auditPayload.eventType,
                },
            },
            async (span) => {
                try {
                    const carrier: Record<string, string> = {};
                    propagation.inject(otelContext.active(), carrier);

                    const queuedPayload = {
                        ...auditPayload,
                        auditEventId: auditEvent.id,
                        ...(carrier.traceparent ? { traceparent: carrier.traceparent } : {}),
                    };
                    const queueResult = await this.queueService.enqueue(JobName.WEBHOOK_EVENT, queuedPayload, {
                        jobId: auditEvent.id,
                    });

                    if (queueResult.jobId !== undefined) {
                        const resolvedJobId = String(queueResult.jobId);
                        span.setAttribute('messaging.message.id', resolvedJobId);
                        updateLogContext({ jobId: resolvedJobId });
                    }

                    await this.eventAuditService.markQueued(auditEvent.id, queueResult.jobId, auditPayload);

                    const duplicate = !recordResult.created;
                    const outcome = duplicate ? IngestionOutcome.DUPLICATE : IngestionOutcome.ACCEPTED;
                    this.metrics?.ingested(duplicate);
                    this.logger?.info('Webhook event accepted and queued', {
                        code_function: 'IngestionService.ingest',
                        outcome,
                        eventType: auditPayload.eventType,
                    });

                    return {
                        accepted: true,
                        duplicate,
                        statusCode: 202,
                        message: 'Payload received and queued for downstream processing.',
                        jobId: queueResult.jobId,
                        eventId: auditEvent.id,
                        payload: queuedPayload,
                    };
                } catch (error) {
                    if (error instanceof Error) {
                        span.recordException(error);
                        span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
                    } else {
                        span.setStatus({ code: SpanStatusCode.ERROR });
                    }
                    throw error;
                } finally {
                    span.end();
                }
            },
        );
    }

    private normalizePayload(payload: unknown, correlationId?: string): WebhookAuditPayload {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new BadRequestException('Payload must be a JSON object.');
        }

        const record = payload as Record<string, unknown>;
        const eventId = record.eventId;
        const eventType = record.eventType;
        const data = record.data;

        if (typeof eventType !== 'string' || eventType.trim().length === 0) {
            throw new BadRequestException('Payload must contain a non-empty eventType.');
        }

        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new BadRequestException('Payload must contain a data object.');
        }

        let idempotencyKey: string | undefined;
        if (eventId !== undefined) {
            if (typeof eventId !== 'string' || eventId.trim().length === 0) {
                throw new BadRequestException('eventId must be a non-empty string when provided.');
            }
            idempotencyKey = eventId;
        }

        return {
            idempotencyKey,
            ...(correlationId ? { correlationId } : {}),
            eventType,
            data: data as Record<string, unknown>,
            receivedAt: new Date().toISOString(),
            source: 'ingestion-api',
        };
    }

    private normalizeStoredPayload(payload: unknown, fallbackCorrelationId?: string): WebhookAuditPayload {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new InternalServerErrorException('Stored webhook payload is invalid.');
        }

        const record = payload as Record<string, unknown>;
        if (
            typeof record.eventType !== 'string' ||
            !record.data ||
            typeof record.data !== 'object' ||
            Array.isArray(record.data) ||
            typeof record.receivedAt !== 'string' ||
            typeof record.source !== 'string' ||
            typeof record.idempotencyKey !== 'string'
        ) {
            throw new InternalServerErrorException('Stored webhook payload is invalid.');
        }

        const storedCorrelationId =
            typeof record.correlationId === 'string' && record.correlationId.length > 0
                ? record.correlationId
                : fallbackCorrelationId;

        return {
            eventType: record.eventType,
            data: record.data as Record<string, unknown>,
            receivedAt: record.receivedAt,
            source: record.source,
            idempotencyKey: record.idempotencyKey,
            ...(storedCorrelationId ? { correlationId: storedCorrelationId } : {}),
        };
    }
}
