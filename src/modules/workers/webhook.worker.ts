import { performance } from 'node:perf_hooks';
import { Injectable, type OnModuleDestroy, type OnModuleInit, Optional } from '@nestjs/common';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { type Job, Worker } from 'bullmq';
import { runWithLogContext } from '../../common/context/request-context';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { AppConfigService } from '../../config/app-config.service';
import { ConsumeOutcome, DeadLetterReason, DeliveryOutcome, QueueName } from '../../domain/enums';
import { EgressService } from '../egress/egress.service';
import { EventAuditService } from '../events/event-audit.service';
import { QueueService } from '../queue/queue.service';
import { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';
import {
    buildDestinationUrl,
    extractEnvelopeMetadata,
    extractParentTraceContext,
    MalformedWebhookJobError,
    normalizeWebhookJobEnvelope,
} from './webhook-job-envelope';

export type ProcessJobOptions = {
    jobId?: string;
    attempt?: number;
};

@Injectable()
export class WebhookWorker implements OnModuleInit, OnModuleDestroy {
    private readonly config: AppConfigService;
    private worker?: Worker;

    constructor(
        private readonly egressService: EgressService,
        private readonly queueService: QueueService,
        private readonly eventAuditService: EventAuditService,
        @Optional() config?: AppConfigService,
        @Optional() private readonly metrics?: HookRouteMetricsService,
        @Optional() private readonly logger?: StructuredLogger,
    ) {
        this.config = config ?? new AppConfigService();
    }

    onModuleInit() {
        this.start();
    }

    async onModuleDestroy() {
        await this.worker?.close();
    }

    start() {
        this.worker = new Worker(this.queueService.mainQueueName, async (job: Job) => this.handleJob(job), {
            connection: this.queueService.getConnectionOptions(),
            autorun: true,
        });

        this.worker.on('completed', (job) => {
            this.logger?.debug('BullMQ job completed', {
                code_function: 'WebhookWorker.onCompleted',
                jobId: job.id === undefined ? undefined : String(job.id),
            });
        });

        this.worker.on('failed', (job, error) => this.handleFailedJob(job, error));
    }

    async process(payload: unknown, options: ProcessJobOptions = {}) {
        const attempt = options.attempt ?? 1;
        const normalizedPayload = normalizeWebhookJobEnvelope(payload);
        const supersededByJobId = await this.findSupersedingJobId(normalizedPayload.auditEventId, options.jobId);

        if (supersededByJobId !== null) {
            this.metrics?.recordDeliveryAttempt(DeliveryOutcome.SUPERSEDED, attempt);
            this.logger?.info('Skipping superseded webhook job after replay', {
                code_function: 'WebhookWorker.process',
                outcome: DeliveryOutcome.SUPERSEDED,
                currentJobId: supersededByJobId,
                eventType: normalizedPayload.eventType,
            });

            return {
                processed: false,
                delivered: false,
                superseded: true,
                currentJobId: supersededByJobId,
                payload: normalizedPayload,
            };
        }

        await this.eventAuditService.markProcessing(normalizedPayload.auditEventId);

        const destination = buildDestinationUrl(this.config.destinationBaseUrl, normalizedPayload.eventType);
        const dispatchResult = await this.egressService.dispatch(destination, normalizedPayload);
        await this.eventAuditService.markDelivered(normalizedPayload.auditEventId);

        this.metrics?.recordDeliveryAttempt(DeliveryOutcome.DELIVERED, attempt);
        const receivedAtMs = Date.parse(normalizedPayload.receivedAt);
        if (Number.isFinite(receivedAtMs)) {
            this.metrics?.recordEndToEnd(DeliveryOutcome.DELIVERED, Date.now() - receivedAtMs);
        }

        this.logger?.info('Webhook event delivered successfully', {
            code_function: 'WebhookWorker.process',
            outcome: DeliveryOutcome.DELIVERED,
            destination,
            eventType: normalizedPayload.eventType,
        });

        return {
            processed: true,
            delivered: true,
            superseded: false,
            destination,
            dispatchResult,
            payload: normalizedPayload,
        };
    }

    shouldMoveToDeadLetterQueue(job: Pick<Job, 'attemptsMade' | 'opts'>, error?: unknown) {
        if (error instanceof MalformedWebhookJobError) {
            return true;
        }

        const maxAttempts = job.opts.attempts ?? 1;
        return job.attemptsMade >= maxAttempts;
    }

    private async handleJob(job: Job) {
        const jobId = job.id === undefined ? undefined : String(job.id);
        const attempt = (job.attemptsMade ?? 0) + 1;
        const metadata = extractEnvelopeMetadata(job.data);
        const parentContext = extractParentTraceContext(metadata.traceparent);
        const tracer = trace.getTracer('hookroute');

        return runWithLogContext(
            {
                correlationId: metadata.correlationId,
                eventId: metadata.auditEventId,
                jobId,
                attempt,
            },
            () =>
                tracer.startActiveSpan(
                    'consume webhook-event',
                    {
                        kind: SpanKind.CONSUMER,
                        attributes: {
                            'messaging.system': 'bullmq',
                            'messaging.destination.name': QueueName.MAIN,
                            'messaging.operation.name': 'consume',
                            'peer.service': 'hookroute-api',
                            ...(jobId ? { 'messaging.message.id': jobId } : {}),
                            ...(metadata.auditEventId ? { 'hookroute.event.id': metadata.auditEventId } : {}),
                            'hookroute.delivery.attempt': attempt,
                        },
                    },
                    parentContext,
                    async (span) => {
                        const startedAt = performance.now();
                        try {
                            const result = await this.process(job.data, { jobId, attempt });
                            const consumeOutcome = result.superseded
                                ? ConsumeOutcome.IGNORED
                                : ConsumeOutcome.DELIVERED;
                            this.metrics?.recordConsume(consumeOutcome, performance.now() - startedAt);

                            return result;
                        } catch (error) {
                            this.metrics?.recordConsume(ConsumeOutcome.FAILED, performance.now() - startedAt);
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
                ),
        );
    }

    private async handleFailedJob(job: Job | undefined, error: Error) {
        if (!job) {
            return;
        }

        const jobId = job.id === undefined ? undefined : String(job.id);
        const metadata = extractEnvelopeMetadata(job.data);

        await runWithLogContext(
            {
                correlationId: metadata.correlationId,
                eventId: metadata.auditEventId,
                jobId,
                attempt: job.attemptsMade,
            },
            async () => {
                try {
                    const supersededByJobId = await this.findSupersedingJobId(metadata.auditEventId, jobId);
                    if (supersededByJobId !== null) {
                        this.logger?.info('Ignoring failure of superseded webhook job', {
                            code_function: 'WebhookWorker.handleFailedJob',
                            outcome: DeliveryOutcome.SUPERSEDED,
                            currentJobId: supersededByJobId,
                        });
                        return;
                    }

                    if (!this.shouldMoveToDeadLetterQueue(job, error)) {
                        await this.eventAuditService.markFailed(metadata.auditEventId, error);
                        this.metrics?.recordDeliveryAttempt(DeliveryOutcome.RETRY_SCHEDULED, job.attemptsMade);
                        this.logger?.warn('Webhook delivery attempt failed; retry scheduled', {
                            code_function: 'WebhookWorker.handleFailedJob',
                            outcome: DeliveryOutcome.RETRY_SCHEDULED,
                            error: error.message,
                        });
                        return;
                    }

                    const reason =
                        error instanceof MalformedWebhookJobError
                            ? DeadLetterReason.MALFORMED_MESSAGE
                            : DeadLetterReason.MAX_ATTEMPTS_EXHAUSTED;

                    await this.eventAuditService.markDeadLettered(metadata.auditEventId, error);
                    await this.queueService.enqueueToDeadLetterQueue(job.data, {
                        jobId: job.id,
                        attemptsMade: job.attemptsMade,
                        failedReason: error.message,
                        reason,
                    });

                    this.metrics?.recordDeliveryAttempt(DeliveryOutcome.DEAD_LETTERED, job.attemptsMade);
                    this.metrics?.recordDeadLetter(reason);
                    if (metadata.receivedAtMs !== undefined) {
                        this.metrics?.recordEndToEnd(DeliveryOutcome.DEAD_LETTERED, Date.now() - metadata.receivedAtMs);
                    }

                    this.logger?.error('Webhook job moved to dead-letter queue', {
                        code_function: 'WebhookWorker.handleFailedJob',
                        outcome: DeliveryOutcome.DEAD_LETTERED,
                        reason,
                        error: error.message,
                    });
                } catch (handlerError) {
                    this.logger?.error('Unhandled error while processing failed job lifecycle hook', {
                        code_function: 'WebhookWorker.handleFailedJob',
                        error: handlerError instanceof Error ? handlerError.message : 'Unknown error',
                    });
                }
            },
        );
    }

    private async findSupersedingJobId(auditEventId: string | undefined, jobId: string | undefined) {
        if (!auditEventId || !jobId || typeof this.eventAuditService.getEventById !== 'function') {
            return null;
        }

        const storedEvent = await this.eventAuditService.getEventById(auditEventId);
        if (storedEvent?.jobId && storedEvent.jobId !== jobId) {
            return storedEvent.jobId;
        }

        return null;
    }
}
