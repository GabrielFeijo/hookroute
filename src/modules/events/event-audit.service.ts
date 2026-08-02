import { Injectable, Logger } from '@nestjs/common';
import type { Prisma, WebhookEvent } from '../../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import type { ListEventsQueryDto } from './dto/list-events-query.dto';

export type WebhookEventStatus = 'received' | 'queued' | 'processing' | 'delivered' | 'failed' | 'dead_lettered';

export type WebhookAuditPayload = {
    eventType: string;
    data: Record<string, unknown>;
    receivedAt: string;
    source: string;
    auditEventId?: string;
    idempotencyKey?: string;
};

export type RecordReceivedResult = {
    event: WebhookEvent;
    created: boolean;
};

@Injectable()
export class EventAuditService {
    private readonly logger = new Logger(EventAuditService.name);

    constructor(private readonly prisma: PrismaService) {}

    async listEvents(query: ListEventsQueryDto & { failureOnly?: boolean }) {
        const limit = query.limit ?? 25;
        const offset = query.offset ?? 0;
        const where: Prisma.WebhookEventWhereInput = {
            ...(query.eventType ? { eventType: query.eventType } : {}),
            ...(query.jobId ? { jobId: query.jobId } : {}),
            ...(query.failureOnly
                ? { status: { in: ['failed', 'dead_lettered'] } }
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
                    status: 'received',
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

            this.logPersistenceError('received', error);
            throw error;
        }
    }

    async markQueued(eventId: string | undefined, jobId: string | number | undefined, payload: WebhookAuditPayload) {
        await this.updateStatus(eventId, 'queued', {
            jobId: jobId == null ? undefined : String(jobId),
            payload: this.toJson({
                ...payload,
                auditEventId: eventId,
                jobId: jobId ?? null,
            }),
        });
    }

    async markProcessing(eventId: string | undefined) {
        await this.updateStatus(eventId, 'processing');
    }

    async markDelivered(eventId: string | undefined) {
        await this.updateStatus(eventId, 'delivered', { lastError: null });
    }

    async markFailed(eventId: string | undefined, error: Error) {
        await this.updateStatus(eventId, 'failed', { lastError: error.message });
    }

    async markDeadLettered(eventId: string | undefined, error: Error) {
        await this.updateStatus(eventId, 'dead_lettered', { lastError: error.message });
    }

    private async updateStatus(
        eventId: string | undefined,
        status: WebhookEventStatus,
        data: { jobId?: string; payload?: Prisma.InputJsonValue; lastError?: string | null } = {},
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
        }
    }

    private toJson(value: unknown) {
        return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
    }

    private logPersistenceError(status: WebhookEventStatus, error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown persistence error';
        this.logger.error(`Failed to persist webhook audit status ${status}: ${message}`);
    }

    private isUniqueConstraintError(error: unknown) {
        return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'P2002');
    }
}
