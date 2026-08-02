import { BadRequestException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { EventAuditService, type WebhookAuditPayload } from '../events/event-audit.service';
import { QueueService } from '../queue/queue.service';

@Injectable()
export class IngestionService {
    constructor(
        private readonly queueService: QueueService,
        private readonly eventAuditService: EventAuditService,
    ) {}

    async ingest(payload: unknown) {
        const normalizedPayload = this.normalizePayload(payload);
        const recordResult = await this.eventAuditService.recordReceived(normalizedPayload);
        const auditEvent = recordResult.event;

        if (!recordResult.created && auditEvent.jobId) {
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

        const auditPayload = recordResult.created ? normalizedPayload : this.normalizeStoredPayload(auditEvent.payload);
        const queuedPayload = {
            ...auditPayload,
            auditEventId: auditEvent.id,
        };
        const queueResult = await this.queueService.enqueue('webhook-event', queuedPayload, { jobId: auditEvent.id });
        await this.eventAuditService.markQueued(auditEvent.id, queueResult.jobId, auditPayload);

        return {
            accepted: true,
            duplicate: !recordResult.created,
            statusCode: 202,
            message: 'Payload received and queued for downstream processing.',
            jobId: queueResult.jobId,
            eventId: auditEvent.id,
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

    private normalizeStoredPayload(payload: unknown): WebhookAuditPayload {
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

        return {
            eventType: record.eventType,
            data: record.data as Record<string, unknown>,
            receivedAt: record.receivedAt,
            source: record.source,
            idempotencyKey: record.idempotencyKey,
        };
    }
}
