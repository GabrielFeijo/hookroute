import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Queue, type QueueOptions } from 'bullmq';

@Injectable()
export class QueueService implements OnModuleDestroy {
    private readonly logger = new Logger(QueueService.name);
    private readonly queue: Queue;
    private readonly dlqQueue: Queue;

    readonly mainQueueName = 'webhook-events';
    readonly deadLetterQueueName = 'webhook-events-dlq';

    constructor() {
        const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
        const connection = { url: redisUrl } satisfies QueueOptions['connection'];

        this.queue = new Queue(this.mainQueueName, { connection });
        this.dlqQueue = new Queue(this.deadLetterQueueName, { connection });

        this.logger.log(`Queue initialized for ${redisUrl}`);
    }

    getConnectionOptions() {
        return { url: process.env.REDIS_URL ?? 'redis://localhost:6379' };
    }

    async enqueue(jobName: string, payload: unknown, options: { jobId?: string } = {}) {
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
        await this.dlqQueue.add('dead-letter-job', {
            payload,
            metadata,
            failedAt: new Date().toISOString(),
        });
    }

    async onModuleDestroy() {
        await Promise.all([this.queue.close(), this.dlqQueue.close()]);
    }
}
