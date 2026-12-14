import { performance } from 'node:perf_hooks';
import { Injectable, type OnModuleDestroy, Optional } from '@nestjs/common';
import { Queue, type QueueOptions } from 'bullmq';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { AppConfigService } from '../../config/app-config.service';
import { JobName, QueueName } from '../../domain/enums';
import { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';

@Injectable()
export class QueueService implements OnModuleDestroy {
    private readonly config: AppConfigService;
    private readonly queue: Queue;
    private readonly dlqQueue: Queue;

    readonly mainQueueName = QueueName.MAIN;
    readonly deadLetterQueueName = QueueName.DEAD_LETTER;

    constructor(
        @Optional() config?: AppConfigService,
        @Optional() private readonly metrics?: HookRouteMetricsService,
        @Optional() private readonly logger?: StructuredLogger,
    ) {
        this.config = config ?? new AppConfigService();
        const connection = { url: this.config.redisUrl } satisfies QueueOptions['connection'];

        this.queue = new Queue(this.mainQueueName, { connection });
        this.dlqQueue = new Queue(this.deadLetterQueueName, { connection });

        this.logger?.info('BullMQ queues initialized', {
            code_function: 'QueueService.constructor',
            mainQueue: this.mainQueueName,
            deadLetterQueue: this.deadLetterQueueName,
        });
    }

    getConnectionOptions() {
        return { url: this.config.redisUrl };
    }

    async enqueue(jobName: JobName, payload: unknown, options: { jobId?: string } = {}) {
        const startedAt = performance.now();
        const job = await this.queue.add(jobName, payload, {
            ...(options.jobId ? { jobId: options.jobId } : {}),
            removeOnComplete: true,
            removeOnFail: false,
            attempts: 5,
            backoff: {
                type: 'exponential',
                delay: 1000,
            },
        });
        this.metrics?.recordQueueEnqueue(QueueName.MAIN, jobName, performance.now() - startedAt);

        return {
            queued: true,
            jobId: job.id,
            jobName,
        };
    }

    async getQueueMetrics() {
        const [mainCounts, deadLetterCounts] = await Promise.all([
            this.queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed', 'paused'),
            this.dlqQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed', 'paused'),
        ]);

        return {
            [this.mainQueueName]: mainCounts,
            [this.deadLetterQueueName]: deadLetterCounts,
        };
    }

    async enqueueToDeadLetterQueue(payload: unknown, metadata: Record<string, unknown>) {
        const startedAt = performance.now();
        await this.dlqQueue.add(JobName.DEAD_LETTER, {
            payload,
            metadata,
            failedAt: new Date().toISOString(),
        });
        this.metrics?.recordQueueEnqueue(QueueName.DEAD_LETTER, JobName.DEAD_LETTER, performance.now() - startedAt);
    }

    async onModuleDestroy() {
        await Promise.all([this.queue.close(), this.dlqQueue.close()]);
    }
}
