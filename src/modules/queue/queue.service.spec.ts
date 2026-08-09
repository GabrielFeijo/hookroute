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

import { Logger } from '@nestjs/common';
import { QueueService } from './queue.service';

describe('QueueService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        delete process.env.REDIS_URL;
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('initializes BullMQ queues with the default Redis connection', () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'log');
        const service = new QueueService();

        expect(service.mainQueueName).toBe('webhook-events');
        expect(service.deadLetterQueueName).toBe('webhook-events-dlq');
        expect(mockQueueConstructor).toHaveBeenNthCalledWith(1, 'webhook-events', {
            connection: { url: 'redis://localhost:6379' },
        });
        expect(mockQueueConstructor).toHaveBeenNthCalledWith(2, 'webhook-events-dlq', {
            connection: { url: 'redis://localhost:6379' },
        });
        expect(service.getConnectionOptions()).toEqual({ url: 'redis://localhost:6379' });
        expect(loggerSpy).toHaveBeenCalledWith('Queue initialized for redis://localhost:6379');
    });

    it('uses REDIS_URL when configured', () => {
        process.env.REDIS_URL = 'redis://redis:6379';

        const service = new QueueService();

        expect(mockQueueConstructor).toHaveBeenCalledWith('webhook-events', {
            connection: { url: 'redis://redis:6379' },
        });
        expect(service.getConnectionOptions()).toEqual({ url: 'redis://redis:6379' });
    });

    it('enqueues webhook jobs with retry policy', async () => {
        mockMainQueue.add.mockResolvedValue({ id: 'job-1' });
        const service = new QueueService();

        await expect(service.enqueue('webhook-event', { eventType: 'order.created' })).resolves.toEqual({
            queued: true,
            jobId: 'job-1',
            jobName: 'webhook-event',
        });

        expect(mockMainQueue.add).toHaveBeenCalledWith(
            'webhook-event',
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
    });

    it('returns metrics for main and dead-letter queues', async () => {
        mockMainQueue.getJobCounts.mockResolvedValue({ waiting: 1 });
        mockDeadLetterQueue.getJobCounts.mockResolvedValue({ failed: 2 });
        const service = new QueueService();

        await expect(service.getQueueMetrics()).resolves.toEqual({
            'webhook-events': { waiting: 1 },
            'webhook-events-dlq': { failed: 2 },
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

        await service.enqueue('webhook-event', { eventType: 'order.created' }, { jobId: 'event-1' });
        await service.onModuleDestroy();

        expect(mockMainQueue.add).toHaveBeenCalledWith(
            'webhook-event',
            { eventType: 'order.created' },
            expect.objectContaining({ jobId: 'event-1' }),
        );
        expect(mockMainQueue.close).toHaveBeenCalled();
        expect(mockDeadLetterQueue.close).toHaveBeenCalled();
    });

    it('adds failed payloads to the dead-letter queue with metadata and timestamp', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
        const service = new QueueService();

        await service.enqueueToDeadLetterQueue({ eventType: 'order.failed' }, { jobId: 'job-1' });

        expect(mockDeadLetterQueue.add).toHaveBeenCalledWith('dead-letter-job', {
            payload: { eventType: 'order.failed' },
            metadata: { jobId: 'job-1' },
            failedAt: '2026-07-18T00:00:00.000Z',
        });
        jest.useRealTimers();
    });
});
