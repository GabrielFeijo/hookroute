import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { QueueService } from '../queue/queue.service';
import type { EventAuditService, WebhookAuditPayload } from './event-audit.service';

export type EventReplayResult = {
    replayed: true;
    eventId: string;
    jobId: string | undefined;
    jobName: string;
    statusCode: 202;
    message: string;
    payload: WebhookAuditPayload;
};

@Injectable()
export class EventReplayService {
    constructor(
        private readonly eventAuditService: EventAuditService,
        private readonly queueService: QueueService,
    ) {}

    async replay(eventId: string): Promise<EventReplayResult> {
        const event = await this.eventAuditService.getEventById(eventId);

        if (!event) {
            throw new NotFoundException('Event not found.');
        }

        const payload = this.normalizeReplayPayload(event.id, event.payload);
        const queueResult = await this.queueService.enqueue('webhook-event', payload);
        await this.eventAuditService.markQueued(event.id, queueResult.jobId, payload);

        return {
            replayed: true,
            eventId: event.id,
            jobId: queueResult.jobId,
            jobName: queueResult.jobName,
            statusCode: 202,
            message: 'Event replay queued for downstream processing.',
            payload,
        };
    }

    private normalizeReplayPayload(eventId: string, payload: unknown): WebhookAuditPayload {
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
        };
    }
}
