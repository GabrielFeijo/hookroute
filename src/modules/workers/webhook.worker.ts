import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { type Job, Worker } from 'bullmq';
import { EgressService } from '../egress/egress.service';
import { EventAuditService } from '../events/event-audit.service';
import { QueueService } from '../queue/queue.service';

@Injectable()
export class WebhookWorker implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(WebhookWorker.name);
    private worker?: Worker;

    constructor(
        private readonly egressService: EgressService,
        private readonly queueService: QueueService,
        private readonly eventAuditService: EventAuditService,
    ) {}

    onModuleInit() {
        this.start();
    }

    async onModuleDestroy() {
        await this.worker?.close();
    }

    start() {
        this.worker = new Worker(this.queueService.mainQueueName, async (job: Job) => this.process(job.data), {
            connection: this.queueService.getConnectionOptions(),
            autorun: true,
        });

        this.worker.on('completed', (job) => {
            this.logger.log(`Job ${job.id} completed successfully`);
        });

        this.worker.on('failed', async (job, error) => {
            if (!job) {
                return;
            }

            this.logger.error(`Job ${job.id} failed: ${error.message}`);
            const auditEventId = this.getAuditEventId(job.data);
            if (!this.shouldMoveToDeadLetterQueue(job)) {
                await this.eventAuditService.markFailed(auditEventId, error);
                return;
            }

            await this.eventAuditService.markDeadLettered(auditEventId, error);
            await this.queueService.enqueueToDeadLetterQueue(job.data, {
                jobId: job.id,
                attemptsMade: job.attemptsMade,
                failedReason: error.message,
            });
        });
    }

    async process(payload: unknown) {
        const normalizedPayload = this.normalizePayload(payload);
        await this.eventAuditService.markProcessing(normalizedPayload.auditEventId);

        const destination = this.buildDestination(normalizedPayload.eventType);
        const dispatchResult = await this.egressService.dispatch(destination, normalizedPayload);
        await this.eventAuditService.markDelivered(normalizedPayload.auditEventId);

        return {
            processed: true,
            delivered: true,
            destination,
            dispatchResult,
            payload: normalizedPayload,
        };
    }

    private normalizePayload(payload: unknown) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new Error('Payload must be a JSON object.');
        }

        const record = payload as Record<string, unknown>;
        const eventType = record.eventType;
        const data = record.data;

        if (typeof eventType !== 'string' || !eventType.trim()) {
            throw new Error('Payload must contain a non-empty eventType.');
        }

        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new Error('Payload must contain a data object.');
        }

        return {
            eventType,
            data,
            receivedAt: record.receivedAt ?? new Date().toISOString(),
            source: record.source ?? 'worker',
            auditEventId: typeof record.auditEventId === 'string' ? record.auditEventId : undefined,
        };
    }

    private getAuditEventId(payload: unknown) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return undefined;
        }

        const auditEventId = (payload as Record<string, unknown>).auditEventId;

        return typeof auditEventId === 'string' ? auditEventId : undefined;
    }

    private buildDestination(eventType: string) {
        const destinationBaseUrl = process.env.WEBHOOK_DESTINATION_BASE_URL ?? 'https://example.com/webhooks';
        const baseUrl = destinationBaseUrl.replace(/\/+$/, '');

        return `${baseUrl}/${encodeURIComponent(eventType)}`;
    }

    shouldMoveToDeadLetterQueue(job: Pick<Job, 'attemptsMade' | 'opts'>) {
        const maxAttempts = job.opts.attempts ?? 1;

        return job.attemptsMade >= maxAttempts;
    }
}
