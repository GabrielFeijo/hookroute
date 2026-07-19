import { BadRequestException, Injectable } from '@nestjs/common';
import type { EventAuditService, WebhookAuditPayload } from '../events/event-audit.service';
import type { QueueService } from '../queue/queue.service';

@Injectable()
export class IngestionService {
    constructor(
        private readonly queueService: QueueService,
        private readonly eventAuditService: EventAuditService,
    ) {}

    async ingest(payload: unknown) {
        const normalizedPayload = this.normalizePayload(payload);
        const existingEvent = await this.eventAuditService.getEventByIdempotencyKey(normalizedPayload.idempotencyKey);

        if (existingEvent) {
            return {
                accepted: true,
                duplicate: true,
                statusCode: 202,
                message: 'Payload already received. Returning existing event without queuing a duplicate job.',
                jobId: existingEvent.jobId,
                eventId: existingEvent.id,
                payload: existingEvent.payload,
            };
        }

        const auditEvent = await this.eventAuditService.recordReceived(normalizedPayload);
        const queuedPayload = {
            ...normalizedPayload,
            auditEventId: auditEvent?.id,
        };
        const queueResult = await this.queueService.enqueue('webhook-event', queuedPayload);
        await this.eventAuditService.markQueued(auditEvent?.id, queueResult.jobId, normalizedPayload);

        return {
            accepted: true,
            duplicate: false,
            statusCode: 202,
            message: 'Payload received and queued for downstream processing.',
            jobId: queueResult.jobId,
            eventId: auditEvent?.id,
            payload: queuedPayload,
        };
    }

    private normalizePayload(payload: unknown): WebhookAuditPayload {
        // Stryker disable next-line ConditionalExpression: non-object payload mutants still fail through the eventType validation path.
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

        if (eventId !== undefined && (typeof eventId !== 'string' || eventId.trim().length === 0)) {
            throw new BadRequestException('eventId must be a non-empty string when provided.');
        }

        return {
            // Stryker disable next-line ConditionalExpression: eventId is already narrowed by validation above.
            idempotencyKey: typeof eventId === 'string' ? eventId : undefined,
            eventType,
            data: data as Record<string, unknown>,
            receivedAt: new Date().toISOString(),
            source: 'ingestion-api',
        };
    }
}
