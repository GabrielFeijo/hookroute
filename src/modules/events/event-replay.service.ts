import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { context as otelContext, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { getLogContext, updateLogContext } from '../../common/context/request-context';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { JobName, QueueName } from '../../domain/enums';
import { QueueService } from '../queue/queue.service';
import { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';
import { EventAuditService, type WebhookAuditPayload } from './event-audit.service';

export type EventReplayResult = {
    replayed: true;
    eventId: string;
    jobId: string | undefined;
    jobName: string;
    statusCode: 202;
    message: string;
};

@Injectable()
export class EventReplayService {
    constructor(
        private readonly eventAuditService: EventAuditService,
        private readonly queueService: QueueService,
        @Optional() private readonly metrics?: HookRouteMetricsService,
        @Optional() private readonly logger?: StructuredLogger,
    ) {}

    async replay(eventId: string, correlationId?: string): Promise<EventReplayResult> {
        const event = await this.eventAuditService.getEventById(eventId);

        if (!event) {
            throw new NotFoundException('Event not found.');
        }

        updateLogContext({ eventId: event.id });
        const resolvedCorrelationId =
            correlationId ?? getLogContext().correlationId ?? event.correlationId ?? undefined;
        const payload = this.normalizeReplayPayload(event.id, event.payload, resolvedCorrelationId);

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
                    'hookroute.event.id': event.id,
                    'hookroute.event.type': payload.eventType,
                    'hookroute.replay': true,
                },
            },
            async (span) => {
                try {
                    const carrier: Record<string, string> = {};
                    propagation.inject(otelContext.active(), carrier);

                    const queuedPayload = {
                        ...payload,
                        ...(carrier.traceparent ? { traceparent: carrier.traceparent } : {}),
                    };
                    const queueResult = await this.queueService.enqueue(JobName.WEBHOOK_EVENT, queuedPayload);

                    if (queueResult.jobId !== undefined) {
                        const resolvedJobId = String(queueResult.jobId);
                        span.setAttribute('messaging.message.id', resolvedJobId);
                        updateLogContext({ jobId: resolvedJobId });
                    }

                    await this.eventAuditService.markQueued(event.id, queueResult.jobId, payload);
                    this.metrics?.replayRequested();
                    this.logger?.info('Webhook event replay queued', {
                        code_function: 'EventReplayService.replay',
                        eventType: payload.eventType,
                    });

                    return {
                        replayed: true as const,
                        eventId: event.id,
                        jobId: queueResult.jobId,
                        jobName: queueResult.jobName,
                        statusCode: 202 as const,
                        message: 'Event replay queued for downstream processing.',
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

    private normalizeReplayPayload(eventId: string, payload: unknown, correlationId?: string): WebhookAuditPayload {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new BadRequestException('Stored event payload cannot be replayed.');
        }

        const record = payload as Record<string, unknown>;
        const eventType = record.eventType;
        const data = record.data;

        if (typeof eventType !== 'string' || eventType.trim().length === 0) {
            throw new BadRequestException('Stored event payload must contain a non-empty eventType.');
        }

        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new BadRequestException('Stored event payload must contain a data object.');
        }

        return {
            eventType,
            data: data as Record<string, unknown>,
            receivedAt: new Date().toISOString(),
            source: typeof record.source === 'string' ? record.source : 'event-replay',
            auditEventId: eventId,
            idempotencyKey: typeof record.idempotencyKey === 'string' ? record.idempotencyKey : undefined,
            ...(correlationId ? { correlationId } : {}),
        };
    }
}
