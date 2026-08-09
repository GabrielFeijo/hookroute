const mockWorkerOn = jest.fn();
const mockWorkerClose = jest.fn();
const mockWorkerConstructor = jest.fn();

jest.mock('bullmq', () => ({
    Worker: jest.fn().mockImplementation((queueName: string, processor: unknown, options: unknown) => {
        mockWorkerConstructor(queueName, processor, options);
        return {
            on: mockWorkerOn,
            close: mockWorkerClose,
        };
    }),
}));

import { Logger } from '@nestjs/common';
import { WebhookWorker } from './webhook.worker';

describe('WebhookWorker', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        queueService.getConnectionOptions.mockReturnValue({ url: 'redis://localhost:6379' });
        queueService.enqueueToDeadLetterQueue.mockResolvedValue(undefined);
        eventAuditService.markProcessing.mockResolvedValue(undefined);
        eventAuditService.markDelivered.mockResolvedValue(undefined);
        eventAuditService.markFailed.mockResolvedValue(undefined);
        eventAuditService.markDeadLettered.mockResolvedValue(undefined);
    });

    afterEach(() => {
        delete process.env.WEBHOOK_DESTINATION_BASE_URL;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });
    const queueService = {
        mainQueueName: 'webhook-events',
        getConnectionOptions: jest.fn(),
        enqueueToDeadLetterQueue: jest.fn(),
    };
    const eventAuditService = {
        markProcessing: jest.fn().mockResolvedValue(undefined),
        markDelivered: jest.fn().mockResolvedValue(undefined),
        markFailed: jest.fn().mockResolvedValue(undefined),
        markDeadLettered: jest.fn().mockResolvedValue(undefined),
    };

    it('transforms the payload and dispatches it to a target destination', async () => {
        const egressService = {
            dispatch: jest.fn().mockResolvedValue({ dispatched: true }),
        };

        const worker = new WebhookWorker(egressService as any, queueService as any, eventAuditService as any);

        const result = await worker.process({
            eventType: 'order.created',
            data: { id: 'abc-123' },
            source: 'ingestion-api',
            receivedAt: '2026-07-18T00:00:00.000Z',
            auditEventId: 'event-1',
        });

        expect(egressService.dispatch).toHaveBeenCalledWith(
            'https://example.com/webhooks/order.created',
            expect.objectContaining({ eventType: 'order.created' }),
        );
        expect(eventAuditService.markProcessing).toHaveBeenCalledWith('event-1');
        expect(eventAuditService.markDelivered).toHaveBeenCalledWith('event-1');
        expect(result).toEqual(
            expect.objectContaining({
                processed: true,
                delivered: true,
            }),
        );
    });

    it('uses a configured webhook destination base URL', async () => {
        process.env.WEBHOOK_DESTINATION_BASE_URL = 'https://webhook.site/test-endpoint///';
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        const egressService = {
            dispatch: jest.fn().mockResolvedValue({ dispatched: true }),
        };
        const worker = new WebhookWorker(egressService as any, queueService as any, eventAuditService as any);

        await worker.process({
            eventType: 'payment/captured',
            data: { id: 'pay-123' },
            auditEventId: 123,
        });

        expect(egressService.dispatch).toHaveBeenCalledWith('https://webhook.site/test-endpoint/payment%2Fcaptured', {
            eventType: 'payment/captured',
            data: { id: 'pay-123' },
            receivedAt: '2026-07-18T00:00:01.000Z',
            source: 'worker',
            auditEventId: undefined,
        });
        expect(eventAuditService.markProcessing).toHaveBeenCalledWith(undefined);
    });

    it('moves jobs to DLQ only after the final retry attempt', () => {
        const worker = new WebhookWorker({} as any, queueService as any, eventAuditService as any);

        expect(
            worker.shouldMoveToDeadLetterQueue({
                attemptsMade: 1,
                opts: { attempts: 5 },
            } as any),
        ).toBe(false);

        expect(
            worker.shouldMoveToDeadLetterQueue({
                attemptsMade: 5,
                opts: { attempts: 5 },
            } as any),
        ).toBe(true);
    });

    it('starts a BullMQ worker on module init', async () => {
        const worker = new WebhookWorker(
            { dispatch: jest.fn().mockResolvedValue({ dispatched: true }) } as any,
            queueService as any,
            eventAuditService as any,
        );

        worker.onModuleInit();

        expect(mockWorkerConstructor).toHaveBeenCalledWith('webhook-events', expect.any(Function), {
            connection: { url: 'redis://localhost:6379' },
            autorun: true,
        });
        expect(mockWorkerOn).toHaveBeenCalledWith('completed', expect.any(Function));
        expect(mockWorkerOn).toHaveBeenCalledWith('failed', expect.any(Function));

        const processor = mockWorkerConstructor.mock.calls[0][1];
        await expect(processor({ data: { eventType: 'order.created', data: {} } })).resolves.toEqual(
            expect.objectContaining({ processed: true }),
        );
    });

    it('logs completed jobs', () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        const worker = new WebhookWorker({ dispatch: jest.fn() } as any, queueService as any, eventAuditService as any);

        worker.start();
        const completedHandler = mockWorkerOn.mock.calls.find(([event]) => event === 'completed')?.[1];
        completedHandler({ id: 'job-1' });

        expect(loggerSpy).toHaveBeenCalledWith('Job job-1 completed successfully');
    });

    it('closes the BullMQ worker during application shutdown', async () => {
        mockWorkerClose.mockResolvedValue(undefined);
        const worker = new WebhookWorker({ dispatch: jest.fn() } as any, queueService as any, eventAuditService as any);

        await worker.onModuleDestroy();
        expect(mockWorkerClose).not.toHaveBeenCalled();

        worker.start();
        await worker.onModuleDestroy();
        expect(mockWorkerClose).toHaveBeenCalled();
    });

    it('ignores failed events without a job', async () => {
        const worker = new WebhookWorker({ dispatch: jest.fn() } as any, queueService as any, eventAuditService as any);

        worker.start();
        const failedHandler = mockWorkerOn.mock.calls.find(([event]) => event === 'failed')?.[1];
        await failedHandler(undefined, new Error('boom'));

        expect(eventAuditService.markFailed).not.toHaveBeenCalled();
        expect(eventAuditService.markDeadLettered).not.toHaveBeenCalled();
        expect(queueService.enqueueToDeadLetterQueue).not.toHaveBeenCalled();
    });

    it('marks failed jobs before the final retry attempt', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const worker = new WebhookWorker({ dispatch: jest.fn() } as any, queueService as any, eventAuditService as any);

        worker.start();
        const failedHandler = mockWorkerOn.mock.calls.find(([event]) => event === 'failed')?.[1];
        await failedHandler(
            {
                id: 'job-1',
                data: { auditEventId: 'event-1' },
                attemptsMade: 1,
                opts: { attempts: 5 },
            },
            new Error('temporary failure'),
        );

        expect(eventAuditService.markFailed).toHaveBeenCalledWith('event-1', expect.any(Error));
        expect(eventAuditService.markDeadLettered).not.toHaveBeenCalled();
        expect(queueService.enqueueToDeadLetterQueue).not.toHaveBeenCalled();
        expect(loggerSpy).toHaveBeenCalledWith('Job job-1 failed: temporary failure');
    });

    it('dead-letters failed jobs on the final retry attempt', async () => {
        jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const worker = new WebhookWorker({ dispatch: jest.fn() } as any, queueService as any, eventAuditService as any);

        worker.start();
        const failedHandler = mockWorkerOn.mock.calls.find(([event]) => event === 'failed')?.[1];
        const job = {
            id: 'job-1',
            data: { auditEventId: 'event-1' },
            attemptsMade: 5,
            opts: { attempts: 5 },
        };
        await failedHandler(job, new Error('permanent failure'));

        expect(eventAuditService.markDeadLettered).toHaveBeenCalledWith('event-1', expect.any(Error));
        expect(queueService.enqueueToDeadLetterQueue).toHaveBeenCalledWith(job.data, {
            jobId: 'job-1',
            attemptsMade: 5,
            failedReason: 'permanent failure',
        });
    });

    it.each([undefined, 'invalid', []])(
        'returns undefined audit id for malformed failed job payload %#',
        async (data) => {
            jest.spyOn(Logger.prototype, 'error').mockImplementation();
            const worker = new WebhookWorker(
                { dispatch: jest.fn() } as any,
                queueService as any,
                eventAuditService as any,
            );

            worker.start();
            const failedHandler = mockWorkerOn.mock.calls.find(([event]) => event === 'failed')?.[1];
            await failedHandler(
                {
                    id: 'job-1',
                    data,
                    attemptsMade: 1,
                    opts: { attempts: 2 },
                },
                new Error('temporary failure'),
            );

            expect(eventAuditService.markFailed).toHaveBeenCalledWith(undefined, expect.any(Error));
        },
    );

    it('ignores non-string audit ids in failed job payloads', async () => {
        jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const worker = new WebhookWorker({ dispatch: jest.fn() } as any, queueService as any, eventAuditService as any);

        worker.start();
        const failedHandler = mockWorkerOn.mock.calls.find(([event]) => event === 'failed')?.[1];
        await failedHandler(
            {
                id: 'job-1',
                data: { auditEventId: 123 },
                attemptsMade: 1,
                opts: { attempts: 2 },
            },
            new Error('temporary failure'),
        );

        expect(eventAuditService.markFailed).toHaveBeenCalledWith(undefined, expect.any(Error));
    });
    it.each([undefined, null, 'invalid', 42, []])(
        'rejects non-object payload %# during processing',
        async (payload) => {
            const worker = new WebhookWorker(
                { dispatch: jest.fn() } as any,
                queueService as any,
                eventAuditService as any,
            );

            await expect(worker.process(payload)).rejects.toThrow('Payload must be a JSON object.');
        },
    );

    it.each([undefined, '', '   ', 42])('rejects invalid eventType %# during processing', async (eventType) => {
        const worker = new WebhookWorker({ dispatch: jest.fn() } as any, queueService as any, eventAuditService as any);

        await expect(worker.process({ eventType, data: {} })).rejects.toThrow(
            'Payload must contain a non-empty eventType.',
        );
    });

    it.each([undefined, null, 'invalid', 42, []])('rejects invalid data %# during processing', async (data) => {
        const worker = new WebhookWorker({ dispatch: jest.fn() } as any, queueService as any, eventAuditService as any);

        await expect(worker.process({ eventType: 'order.created', data })).rejects.toThrow(
            'Payload must contain a data object.',
        );
    });

    it('uses one attempt as default DLQ threshold', () => {
        const worker = new WebhookWorker({} as any, queueService as any, eventAuditService as any);

        expect(worker.shouldMoveToDeadLetterQueue({ attemptsMade: 1, opts: {} } as any)).toBe(true);
    });
});
