const mockMainQueue = {
    add: jest.fn(),
    getJobCounts: jest.fn(),
    close: jest.fn(),
};
const mockDeadLetterQueue = {
    add: jest.fn(),
    getJobCounts: jest.fn(),
    close: jest.fn(),
};
const mockQueueConstructor = jest.fn();

jest.mock('bullmq', () => ({
    Queue: jest.fn().mockImplementation((name: string, options: unknown) => {
        mockQueueConstructor(name, options);
        return name === 'webhook-events' ? mockMainQueue : mockDeadLetterQueue;
    }),
}));

import { performance } from 'node:perf_hooks';
import type { StructuredLogger } from '../../common/logger/structured.logger';
import { AppConfigService } from '../../config/app-config.service';
import { JobName, QueueName } from '../../domain/enums';
import type { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';
import { QueueService } from './queue.service';

describe('QueueService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        delete process.env.REDIS_URL;
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('initializes BullMQ queues with default AppConfigService and structured logger without leaking credentials', () => {
        const logger = { info: jest.fn() };
        const service = new QueueService(undefined, undefined, logger as unknown as StructuredLogger);

        expect(service.mainQueueName).toBe(QueueName.MAIN);
        expect(service.deadLetterQueueName).toBe(QueueName.DEAD_LETTER);
        expect(mockQueueConstructor).toHaveBeenNthCalledWith(1, QueueName.MAIN, {
            connection: { url: 'redis://localhost:6379' },
        });
        expect(mockQueueConstructor).toHaveBeenNthCalledWith(2, QueueName.DEAD_LETTER, {
            connection: { url: 'redis://localhost:6379' },
        });
        expect(service.getConnectionOptions()).toEqual({ url: 'redis://localhost:6379' });
        expect(logger.info).toHaveBeenCalledWith('BullMQ queues initialized', {
            code_function: 'QueueService.constructor',
            mainQueue: QueueName.MAIN,
            deadLetterQueue: QueueName.DEAD_LETTER,
        });
    });

    it('uses injected AppConfigService REDIS_URL', () => {
        const config = new AppConfigService({ REDIS_URL: 'redis://redis:6379' });
        const service = new QueueService(config);

        expect(mockQueueConstructor).toHaveBeenCalledWith(QueueName.MAIN, {
            connection: { url: 'redis://redis:6379' },
        });
        expect(service.getConnectionOptions()).toEqual({ url: 'redis://redis:6379' });
    });

    it('enqueues webhook jobs with retry policy and records enqueue latency metric', async () => {
        jest.spyOn(performance, 'now').mockReturnValueOnce(10).mockReturnValueOnce(16);
        mockMainQueue.add.mockResolvedValue({ id: 'job-1' });
        const metrics = { recordQueueEnqueue: jest.fn() };
        const service = new QueueService(undefined, metrics as unknown as HookRouteMetricsService);

        await expect(service.enqueue(JobName.WEBHOOK_EVENT, { eventType: 'order.created' })).resolves.toEqual({
            queued: true,
            jobId: 'job-1',
            jobName: JobName.WEBHOOK_EVENT,
        });

        expect(mockMainQueue.add).toHaveBeenCalledWith(
            JobName.WEBHOOK_EVENT,
            { eventType: 'order.created' },
            {
                removeOnComplete: true,
                removeOnFail: false,
                attempts: 5,
                backoff: {
                    type: 'exponential',
                    delay: 1000,
                },
            },
        );
        expect(metrics.recordQueueEnqueue).toHaveBeenCalledWith(QueueName.MAIN, JobName.WEBHOOK_EVENT, 6);
    });

    it('returns metrics for main and dead-letter queues', async () => {
        mockMainQueue.getJobCounts.mockResolvedValue({ waiting: 1 });
        mockDeadLetterQueue.getJobCounts.mockResolvedValue({ failed: 2 });
        const service = new QueueService();

        await expect(service.getQueueMetrics()).resolves.toEqual({
            [QueueName.MAIN]: { waiting: 1 },
            [QueueName.DEAD_LETTER]: { failed: 2 },
        });
        expect(mockMainQueue.getJobCounts).toHaveBeenCalledWith(
            'waiting',
            'active',
            'completed',
            'failed',
            'delayed',
            'paused',
        );
        expect(mockDeadLetterQueue.getJobCounts).toHaveBeenCalledWith(
            'waiting',
            'active',
            'completed',
            'failed',
            'delayed',
            'paused',
        );
    });

    it('uses a deterministic BullMQ job id and closes both queues on shutdown', async () => {
        mockMainQueue.add.mockResolvedValue({ id: 'event-1' });
        mockMainQueue.close.mockResolvedValue(undefined);
        mockDeadLetterQueue.close.mockResolvedValue(undefined);
        const service = new QueueService();

        await service.enqueue(JobName.WEBHOOK_EVENT, { eventType: 'order.created' }, { jobId: 'event-1' });
        await service.onModuleDestroy();

        expect(mockMainQueue.add).toHaveBeenCalledWith(
            JobName.WEBHOOK_EVENT,
            { eventType: 'order.created' },
            expect.objectContaining({ jobId: 'event-1' }),
        );
        expect(mockMainQueue.close).toHaveBeenCalledTimes(1);
        expect(mockDeadLetterQueue.close).toHaveBeenCalledTimes(1);
    });

    it('adds failed payloads to the dead-letter queue and records DLQ enqueue duration', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
        jest.spyOn(performance, 'now').mockReturnValueOnce(20).mockReturnValueOnce(23);
        const metrics = { recordQueueEnqueue: jest.fn() };
        const service = new QueueService(undefined, metrics as unknown as HookRouteMetricsService);

        await service.enqueueToDeadLetterQueue({ eventType: 'order.failed' }, { jobId: 'job-1' });

        expect(mockDeadLetterQueue.add).toHaveBeenCalledWith(JobName.DEAD_LETTER, {
            payload: { eventType: 'order.failed' },
            metadata: { jobId: 'job-1' },
            failedAt: '2026-07-18T00:00:00.000Z',
        });
        expect(metrics.recordQueueEnqueue).toHaveBeenCalledWith(QueueName.DEAD_LETTER, JobName.DEAD_LETTER, 3);
    });
});
