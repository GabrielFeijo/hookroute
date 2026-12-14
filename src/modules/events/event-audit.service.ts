import { Injectable, Optional } from '@nestjs/common';
import type { Prisma, WebhookEvent } from '../../../generated/prisma';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { WebhookEventStatus } from '../../domain/enums';
import { PrismaService } from '../prisma/prisma.service';
import type { ListEventsQueryDto } from './dto/list-events-query.dto';

export { WebhookEventStatus } from '../../domain/enums';

export type WebhookAuditPayload = {
    eventType: string;
    data: Record<string, unknown>;
    receivedAt: string;
    source: string;
    auditEventId?: string;
    idempotencyKey?: string;
    correlationId?: string;
    traceparent?: string;
};

export type RecordReceivedResult = {
    event: WebhookEvent;
    created: boolean;
};

@Injectable()
export class EventAuditService {
    constructor(
        private readonly prisma: PrismaService,
        @Optional() private readonly logger?: StructuredLogger,
    ) {}

    async listEvents(query: ListEventsQueryDto & { failureOnly?: boolean }) {
        const limit = query.limit ?? 25;
        const offset = query.offset ?? 0;
        const where: Prisma.WebhookEventWhereInput = {
            ...(query.eventType ? { eventType: query.eventType } : {}),
            ...(query.jobId ? { jobId: query.jobId } : {}),
            ...(query.failureOnly
                ? { status: { in: [WebhookEventStatus.FAILED, WebhookEventStatus.DEAD_LETTERED] } }
                : query.status
                  ? { status: query.status }
                  : {}),
        };

        const [total, items] = await this.prisma.$transaction([
            this.prisma.webhookEvent.count({ where }),
            this.prisma.webhookEvent.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                take: limit,
                skip: offset,
            }),
        ]);

        return {
            total,
            limit,
            offset,
            items,
        };
    }

    async getEventById(id: string) {
        return this.prisma.webhookEvent.findUnique({
            where: { id },
        });
    }

    async getEventByIdempotencyKey(idempotencyKey: string | undefined) {
        if (!idempotencyKey) {
            return undefined;
        }

        return this.prisma.webhookEvent.findUnique({
            where: { idempotencyKey },
        });
    }

    async recordReceived(payload: WebhookAuditPayload): Promise<RecordReceivedResult> {
        const auditPayload = this.toJson(payload);

        try {
            const event = await this.prisma.webhookEvent.create({
                data: {
                    eventType: payload.eventType,
                    provider: payload.source,
                    idempotencyKey: payload.idempotencyKey,
                    ...(payload.correlationId ? { correlationId: payload.correlationId } : {}),
                    status: WebhookEventStatus.RECEIVED,
                    payload: auditPayload,
                },
            });
            return { event, created: true };
        } catch (error) {
            if (payload.idempotencyKey && this.isUniqueConstraintError(error)) {
                const event = await this.getEventByIdempotencyKey(payload.idempotencyKey);
                if (event) {
                    return { event, created: false };
                }
            }

            this.logPersistenceError(WebhookEventStatus.RECEIVED, error);
            throw error;
        }
    }

    async markQueued(eventId: string | undefined, jobId: string | number | undefined, payload: WebhookAuditPayload) {
        await this.updateStatus(eventId, WebhookEventStatus.QUEUED, {
            jobId: jobId == null ? undefined : String(jobId),
            ...(payload.correlationId ? { correlationId: payload.correlationId } : {}),
            payload: this.toJson({
                ...payload,
                auditEventId: eventId,
                jobId: jobId ?? null,
            }),
        });
    }

    async markProcessing(eventId: string | undefined) {
        await this.updateStatus(eventId, WebhookEventStatus.PROCESSING);
    }

    async markDelivered(eventId: string | undefined) {
        await this.updateStatus(eventId, WebhookEventStatus.DELIVERED, { lastError: null });
    }

    async markFailed(eventId: string | undefined, error: Error) {
        await this.updateStatus(eventId, WebhookEventStatus.FAILED, { lastError: error.message });
    }

    async markDeadLettered(eventId: string | undefined, error: Error) {
        await this.updateStatus(eventId, WebhookEventStatus.DEAD_LETTERED, { lastError: error.message });
    }

    private async updateStatus(
        eventId: string | undefined,
        status: WebhookEventStatus,
        data: {
            jobId?: string;
            correlationId?: string;
            payload?: Prisma.InputJsonValue;
            lastError?: string | null;
        } = {},
    ) {
        if (!eventId) {
            return;
        }

        try {
            await this.prisma.webhookEvent.update({
                where: { id: eventId },
                data: {
                    status,
                    ...data,
                },
            });
        } catch (error) {
            this.logPersistenceError(status, error);
            throw error;
        }
    }

    private toJson(value: unknown) {
        return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
    }

    private logPersistenceError(status: WebhookEventStatus, error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown persistence error';
        this.logger?.error(`Failed to persist webhook audit status ${status}: ${message}`, {
            code_function: 'EventAuditService.logPersistenceError',
            status,
            error: message,
        });
    }

    private isUniqueConstraintError(error: unknown) {
        return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'P2002');
    }
}
