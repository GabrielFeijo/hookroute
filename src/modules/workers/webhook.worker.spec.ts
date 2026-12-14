const mockWorkerOn = jest.fn();
const mockWorkerClose = jest.fn();
const mockWorkerConstructor = jest.fn();

jest.mock('bullmq', () => {
    const actual = jest.requireActual('bullmq');
    return {
        ...actual,
        Worker: jest.fn().mockImplementation((queueName: string, processor: unknown, options: unknown) => {
            mockWorkerConstructor(queueName, processor, options);
            return {
                on: mockWorkerOn,
                close: mockWorkerClose,
            };
        }),
    };
});

import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { StructuredLogger } from '../../common/logger/structured.logger';
import { AppConfigService } from '../../config/app-config.service';
import { ConsumeOutcome, DeadLetterReason, DeliveryOutcome, QueueName } from '../../domain/enums';
import type { EgressService } from '../egress/egress.service';
import type { EventAuditService } from '../events/event-audit.service';
import type { QueueService } from '../queue/queue.service';
import type { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';
import { WebhookWorker } from './webhook.worker';
import { MalformedWebhookJobError } from './webhook-job-envelope';

describe('WebhookWorker', () => {
    const queueService = {
        mainQueueName: QueueName.MAIN,
        getConnectionOptions: jest.fn(),
        enqueueToDeadLetterQueue: jest.fn(),
    };
    const eventAuditService = {
        getEventById: jest.fn(),
        markProcessing: jest.fn(),
        markDelivered: jest.fn(),
        markFailed: jest.fn(),
        markDeadLettered: jest.fn(),
    };

    beforeEach(() => {
        jest.clearAllMocks();
        queueService.getConnectionOptions.mockReturnValue({ url: 'redis://localhost:6379' });
        queueService.enqueueToDeadLetterQueue.mockResolvedValue(undefined);
        eventAuditService.getEventById.mockResolvedValue(null);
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

    it('processes valid payloads, records delivery and end-to-end metrics, and logs outcome', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:02.000Z'));
        const egressService = {
            dispatch: jest.fn().mockResolvedValue({ dispatched: true, statusCode: 200 }),
        };
        const metrics = {
            recordDeliveryAttempt: jest.fn(),
            recordEndToEnd: jest.fn(),
            recordConsume: jest.fn(),
            recordDeadLetter: jest.fn(),
        };
        const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

        const worker = new WebhookWorker(
            egressService as unknown as EgressService,
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
            new AppConfigService({ WEBHOOK_DESTINATION_BASE_URL: 'https://example.com/webhooks' }),
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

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
        expect(metrics.recordDeliveryAttempt).toHaveBeenCalledWith(DeliveryOutcome.DELIVERED, 1);
        expect(metrics.recordEndToEnd).toHaveBeenCalledWith(DeliveryOutcome.DELIVERED, 2000);
        expect(logger.info).toHaveBeenCalledWith('Webhook event delivered successfully', {
            code_function: 'WebhookWorker.process',
            outcome: DeliveryOutcome.DELIVERED,
            destination: 'https://example.com/webhooks/order.created',
            eventType: 'order.created',
        });
        expect(result).toEqual(
            expect.objectContaining({
                processed: true,
                delivered: true,
                superseded: false,
            }),
        );

        await worker.process({
            eventType: 'order.unparseable-time',
            data: { id: 'abc-2' },
            receivedAt: 'invalid-date',
        });
        expect(metrics.recordEndToEnd).toHaveBeenCalledTimes(1);
    });

    it('short-circuits superseded jobs after replay without dispatching or mutating audit state', async () => {
        const egressService = { dispatch: jest.fn() };
        const metrics = {
            recordDeliveryAttempt: jest.fn(),
            recordEndToEnd: jest.fn(),
            recordConsume: jest.fn(),
        };
        const logger = { info: jest.fn(), debug: jest.fn() };
        eventAuditService.getEventById.mockResolvedValue({ id: 'event-1', jobId: 'job-replay-99' });

        const worker = new WebhookWorker(
            egressService as unknown as EgressService,
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
            new AppConfigService({}),
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

        const result = await worker.process(
            {
                eventType: 'order.created',
                data: { id: '1' },
                auditEventId: 'event-1',
            },
            { jobId: 'job-stale-1', attempt: 2 },
        );

        expect(result).toEqual(
            expect.objectContaining({
                processed: false,
                delivered: false,
                superseded: true,
                currentJobId: 'job-replay-99',
            }),
        );
        expect(egressService.dispatch).not.toHaveBeenCalled();
        expect(eventAuditService.markProcessing).not.toHaveBeenCalled();
        expect(metrics.recordDeliveryAttempt).toHaveBeenCalledWith(DeliveryOutcome.SUPERSEDED, 2);
        expect(logger.info).toHaveBeenCalledWith('Skipping superseded webhook job after replay', {
            code_function: 'WebhookWorker.process',
            outcome: DeliveryOutcome.SUPERSEDED,
            currentJobId: 'job-replay-99',
            eventType: 'order.created',
        });
    });

    it('executes BullMQ jobs inside CONSUMER spans linked to W3C traceparent and records consume metrics', async () => {
        const recordException = jest.fn();
        const setStatus = jest.fn();
        const end = jest.fn();
        const startActiveSpan = jest.fn((_name, _opts, _ctx, fn) => fn({ recordException, setStatus, end }));
        jest.spyOn(trace, 'getTracer').mockReturnValue({
            startActiveSpan,
        } as unknown as ReturnType<typeof trace.getTracer>);

        const egressService = {
            dispatch: jest
                .fn()
                .mockResolvedValueOnce({ dispatched: true })
                .mockRejectedValueOnce(new Error('egress boom'))
                .mockRejectedValueOnce('raw egress failure'),
        };
        const metrics = {
            recordDeliveryAttempt: jest.fn(),
            recordEndToEnd: jest.fn(),
            recordConsume: jest.fn(),
        };
        const logger = { info: jest.fn(), debug: jest.fn() };

        const worker = new WebhookWorker(
            egressService as unknown as EgressService,
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
            undefined,
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

        worker.onModuleInit();

        expect(mockWorkerConstructor).toHaveBeenCalledWith(QueueName.MAIN, expect.any(Function), {
            connection: { url: 'redis://localhost:6379' },
            autorun: true,
        });

        const processor = mockWorkerConstructor.mock.calls[0][1] as (job: unknown) => Promise<unknown>;
        await expect(
            processor({
                id: 'job-1',
                attemptsMade: 0,
                data: {
                    eventType: 'order.created',
                    data: {},
                    auditEventId: 'event-1',
                    correlationId: 'corr-1',
                    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                },
            }),
        ).resolves.toEqual(expect.objectContaining({ processed: true }));

        expect(startActiveSpan).toHaveBeenCalledWith(
            'consume webhook-event',
            {
                kind: SpanKind.CONSUMER,
                attributes: {
                    'messaging.system': 'bullmq',
                    'messaging.destination.name': QueueName.MAIN,
                    'messaging.operation.name': 'consume',
                    'peer.service': 'hookroute-api',
                    'messaging.message.id': 'job-1',
                    'hookroute.event.id': 'event-1',
                    'hookroute.delivery.attempt': 1,
                },
            },
            expect.anything(),
            expect.any(Function),
        );
        expect(metrics.recordConsume).toHaveBeenCalledWith(ConsumeOutcome.DELIVERED, expect.any(Number));

        eventAuditService.getEventById.mockResolvedValueOnce({ id: 'event-1', jobId: 'job-newer' });
        await processor({
            id: 'job-1',
            attemptsMade: 1,
            data: { eventType: 'order.created', data: {}, auditEventId: 'event-1' },
        });
        expect(metrics.recordConsume).toHaveBeenCalledWith(ConsumeOutcome.IGNORED, expect.any(Number));

        await expect(
            processor({
                id: undefined,
                attemptsMade: undefined,
                data: { eventType: 'order.created', data: {} },
            }),
        ).rejects.toThrow('egress boom');
        expect(metrics.recordConsume).toHaveBeenCalledWith(ConsumeOutcome.FAILED, expect.any(Number));
        expect(recordException).toHaveBeenCalledWith(expect.objectContaining({ message: 'egress boom' }));
        expect(setStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR, message: 'egress boom' });

        await expect(
            processor({
                id: 'job-4',
                attemptsMade: 0,
                data: { eventType: 'order.created', data: {} },
            }),
        ).rejects.toBe('raw egress failure');
        expect(setStatus).toHaveBeenLastCalledWith({ code: SpanStatusCode.ERROR });
        expect(end).toHaveBeenCalledTimes(4);

        const completedHandler = mockWorkerOn.mock.calls.find(([event]) => event === 'completed')?.[1];
        completedHandler({ id: 'job-1' });
        completedHandler({ id: undefined });
        expect(logger.debug).toHaveBeenCalledWith('BullMQ job completed', {
            code_function: 'WebhookWorker.onCompleted',
            jobId: 'job-1',
        });
    });

    it('closes the BullMQ worker during application shutdown', async () => {
        mockWorkerClose.mockResolvedValue(undefined);
        const worker = new WebhookWorker(
            { dispatch: jest.fn() } as unknown as EgressService,
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
        );

        await worker.onModuleDestroy();
        expect(mockWorkerClose).not.toHaveBeenCalled();

        worker.start();
        await worker.onModuleDestroy();
        expect(mockWorkerClose).toHaveBeenCalledTimes(1);
    });

    it('evaluates DLQ movement for retry exhaustion and MalformedWebhookJobError', () => {
        const worker = new WebhookWorker(
            {} as unknown as EgressService,
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
        );

        expect(worker.shouldMoveToDeadLetterQueue({ attemptsMade: 1, opts: { attempts: 5 } })).toBe(false);
        expect(worker.shouldMoveToDeadLetterQueue({ attemptsMade: 5, opts: { attempts: 5 } })).toBe(true);
        expect(worker.shouldMoveToDeadLetterQueue({ attemptsMade: 1, opts: {} })).toBe(true);
        expect(
            worker.shouldMoveToDeadLetterQueue(
                { attemptsMade: 1, opts: { attempts: 5 } },
                new MalformedWebhookJobError('bad'),
            ),
        ).toBe(true);
    });

    it('handles failed jobs safely: ignores missing/superseded jobs, schedules retries, dead-letters exhausted or malformed jobs, and catches hook exceptions', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:10.000Z'));
        const metrics = {
            recordDeliveryAttempt: jest.fn(),
            recordDeadLetter: jest.fn(),
            recordEndToEnd: jest.fn(),
        };
        const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
        const worker = new WebhookWorker(
            { dispatch: jest.fn() } as unknown as EgressService,
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
            new AppConfigService({}),
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

        worker.start();
        const failedHandler = mockWorkerOn.mock.calls.find(([event]) => event === 'failed')?.[1];

        await failedHandler(undefined, new Error('no job'));
        expect(eventAuditService.markFailed).not.toHaveBeenCalled();

        eventAuditService.getEventById.mockResolvedValueOnce({ id: 'event-1', jobId: 'job-replay-2' });
        await failedHandler(
            {
                id: 'job-stale-1',
                data: { auditEventId: 'event-1' },
                attemptsMade: 1,
                opts: { attempts: 5 },
            },
            new Error('stale failure'),
        );
        expect(logger.info).toHaveBeenCalledWith('Ignoring failure of superseded webhook job', {
            code_function: 'WebhookWorker.handleFailedJob',
            outcome: DeliveryOutcome.SUPERSEDED,
            currentJobId: 'job-replay-2',
        });
        expect(eventAuditService.markFailed).not.toHaveBeenCalled();

        await failedHandler(
            {
                id: 'job-1',
                data: { auditEventId: 'event-1', receivedAt: '2026-07-18T00:00:00.000Z' },
                attemptsMade: 1,
                opts: { attempts: 5 },
            },
            new Error('temporary failure'),
        );
        expect(eventAuditService.markFailed).toHaveBeenCalledWith('event-1', expect.any(Error));
        expect(metrics.recordDeliveryAttempt).toHaveBeenCalledWith(DeliveryOutcome.RETRY_SCHEDULED, 1);
        expect(logger.warn).toHaveBeenCalledWith('Webhook delivery attempt failed; retry scheduled', {
            code_function: 'WebhookWorker.handleFailedJob',
            outcome: DeliveryOutcome.RETRY_SCHEDULED,
            error: 'temporary failure',
        });

        const exhaustedJob = {
            id: 'job-2',
            data: { auditEventId: 'event-2', receivedAt: '2026-07-18T00:00:00.000Z' },
            attemptsMade: 5,
            opts: { attempts: 5 },
        };
        await failedHandler(exhaustedJob, new Error('permanent failure'));
        expect(eventAuditService.markDeadLettered).toHaveBeenCalledWith('event-2', expect.any(Error));
        expect(queueService.enqueueToDeadLetterQueue).toHaveBeenCalledWith(exhaustedJob.data, {
            jobId: 'job-2',
            attemptsMade: 5,
            failedReason: 'permanent failure',
            reason: DeadLetterReason.MAX_ATTEMPTS_EXHAUSTED,
        });
        expect(metrics.recordDeliveryAttempt).toHaveBeenCalledWith(DeliveryOutcome.DEAD_LETTERED, 5);
        expect(metrics.recordDeadLetter).toHaveBeenCalledWith(DeadLetterReason.MAX_ATTEMPTS_EXHAUSTED);
        expect(metrics.recordEndToEnd).toHaveBeenCalledWith(DeliveryOutcome.DEAD_LETTERED, 10_000);

        const malformedJob = {
            id: undefined,
            data: 'corrupted',
            attemptsMade: 1,
            opts: { attempts: 5 },
        };
        await failedHandler(malformedJob, new MalformedWebhookJobError('Payload must be a JSON object.'));
        expect(metrics.recordDeadLetter).toHaveBeenCalledWith(DeadLetterReason.MALFORMED_MESSAGE);

        eventAuditService.markFailed.mockRejectedValueOnce(new Error('db write crashed'));
        await failedHandler(
            {
                id: 'job-3',
                data: { auditEventId: 'event-3' },
                attemptsMade: 1,
                opts: { attempts: 3 },
            },
            new Error('temporary'),
        );
        expect(logger.error).toHaveBeenCalledWith('Unhandled error while processing failed job lifecycle hook', {
            code_function: 'WebhookWorker.handleFailedJob',
            error: 'db write crashed',
        });

        eventAuditService.markFailed.mockRejectedValueOnce('raw crash');
        await failedHandler(
            {
                id: 'job-4',
                data: {},
                attemptsMade: 1,
                opts: { attempts: 3 },
            },
            new Error('temporary'),
        );
        expect(logger.error).toHaveBeenLastCalledWith('Unhandled error while processing failed job lifecycle hook', {
            code_function: 'WebhookWorker.handleFailedJob',
            error: 'Unknown error',
        });
    });

    it('rejects malformed envelopes during direct process calls and handles audit service without getEventById', async () => {
        const minimalAudit = {
            markProcessing: jest.fn().mockResolvedValue(undefined),
            markDelivered: jest.fn().mockResolvedValue(undefined),
        };
        const worker = new WebhookWorker(
            { dispatch: jest.fn().mockResolvedValue({ dispatched: true }) } as unknown as EgressService,
            queueService as unknown as QueueService,
            minimalAudit as unknown as EventAuditService,
        );

        await expect(worker.process(null)).rejects.toThrow('Payload must be a JSON object.');
        await expect(
            worker.process({ eventType: 'order.created', data: {}, auditEventId: 'evt-1' }, { jobId: 'j-1' }),
        ).resolves.toEqual(expect.objectContaining({ delivered: true }));
    });
});
