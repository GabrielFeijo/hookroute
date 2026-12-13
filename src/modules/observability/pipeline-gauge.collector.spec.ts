import { type BatchObservableCallback, metrics } from '@opentelemetry/api';
import type { StructuredLogger } from '../../common/logger/structured.logger';
import { QueueName, WebhookEventStatus } from '../../domain/enums';
import type { PrismaService } from '../prisma/prisma.service';
import type { QueueService } from '../queue/queue.service';
import { PipelineGaugeCollector } from './pipeline-gauge.collector';

describe('PipelineGaugeCollector', () => {
    const gauges = new Map<string, { name: string }>();
    let registeredCallback: BatchObservableCallback | undefined;
    let registeredObservables: unknown[] = [];
    const addBatchObservableCallback = jest.fn((cb: BatchObservableCallback, observables: unknown[]) => {
        registeredCallback = cb;
        registeredObservables = observables;
    });
    const removeBatchObservableCallback = jest.fn();

    beforeEach(() => {
        gauges.clear();
        registeredCallback = undefined;
        registeredObservables = [];
        jest.clearAllMocks();

        jest.spyOn(metrics, 'getMeter').mockReturnValue({
            createObservableGauge: jest.fn((name: string) => {
                const gauge = { name };
                gauges.set(name, gauge);
                return gauge;
            }),
            addBatchObservableCallback,
            removeBatchObservableCallback,
        } as unknown as ReturnType<typeof metrics.getMeter>);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('observes all lifecycle event statuses (defaulting missing to 0) and BullMQ queue counts', async () => {
        const prisma = {
            webhookEvent: {
                groupBy: jest.fn().mockResolvedValue([
                    { status: WebhookEventStatus.DELIVERED, _count: { status: 15 } },
                    { status: WebhookEventStatus.DEAD_LETTERED, _count: { status: 2 } },
                ]),
            },
        };
        const queueService = {
            getQueueMetrics: jest.fn().mockResolvedValue({
                [QueueName.MAIN]: { waiting: 3, active: 1, delayed: 2 },
                [QueueName.DEAD_LETTER]: { waiting: 2, failed: 0 },
            }),
        };
        const logger = { warn: jest.fn() };

        const collector = new PipelineGaugeCollector(
            prisma as unknown as PrismaService,
            queueService as unknown as QueueService,
            logger as unknown as StructuredLogger,
        );

        expect(metrics.getMeter).toHaveBeenCalledWith('hookroute');
        expect(registeredObservables).toEqual([
            gauges.get('hookroute.events.stored'),
            gauges.get('hookroute.queue.jobs'),
        ]);

        const observe = jest.fn();
        await registeredCallback?.({ observe });

        expect(prisma.webhookEvent.groupBy).toHaveBeenCalledWith({
            by: ['status'],
            _count: { status: true },
        });
        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.events.stored'), 0, {
            status: WebhookEventStatus.RECEIVED,
        });
        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.events.stored'), 0, {
            status: WebhookEventStatus.QUEUED,
        });
        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.events.stored'), 0, {
            status: WebhookEventStatus.PROCESSING,
        });
        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.events.stored'), 15, {
            status: WebhookEventStatus.DELIVERED,
        });
        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.events.stored'), 0, {
            status: WebhookEventStatus.FAILED,
        });
        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.events.stored'), 2, {
            status: WebhookEventStatus.DEAD_LETTERED,
        });

        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.queue.jobs'), 3, {
            queue: QueueName.MAIN,
            state: 'waiting',
        });
        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.queue.jobs'), 2, {
            queue: QueueName.MAIN,
            state: 'delayed',
        });
        expect(observe).toHaveBeenCalledWith(gauges.get('hookroute.queue.jobs'), 2, {
            queue: QueueName.DEAD_LETTER,
            state: 'waiting',
        });
        expect(logger.warn).not.toHaveBeenCalled();

        collector.onModuleDestroy();
        expect(removeBatchObservableCallback).toHaveBeenCalledWith(registeredCallback, registeredObservables);
    });

    it('logs structured warnings without throwing when Postgres or Redis sampling fails', async () => {
        const prisma = {
            webhookEvent: {
                groupBy: jest.fn().mockRejectedValueOnce(new Error('pg timeout')).mockRejectedValueOnce('raw failure'),
            },
        };
        const queueService = {
            getQueueMetrics: jest
                .fn()
                .mockRejectedValueOnce(new Error('redis down'))
                .mockRejectedValueOnce('raw redis error'),
        };
        const logger = { warn: jest.fn() };

        new PipelineGaugeCollector(
            prisma as unknown as PrismaService,
            queueService as unknown as QueueService,
            logger as unknown as StructuredLogger,
        );

        const observe = jest.fn();
        await registeredCallback?.({ observe });
        expect(observe).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith('Failed to sample stored event gauges', {
            code_function: 'PipelineGaugeCollector.collectStoredEvents',
            error: 'pg timeout',
        });
        expect(logger.warn).toHaveBeenCalledWith('Failed to sample queue depth gauges', {
            code_function: 'PipelineGaugeCollector.collectQueueJobs',
            error: 'redis down',
        });

        await registeredCallback?.({ observe });
        expect(logger.warn).toHaveBeenCalledWith('Failed to sample stored event gauges', {
            code_function: 'PipelineGaugeCollector.collectStoredEvents',
            error: 'Unknown error',
        });
        expect(logger.warn).toHaveBeenCalledWith('Failed to sample queue depth gauges', {
            code_function: 'PipelineGaugeCollector.collectQueueJobs',
            error: 'Unknown error',
        });
    });
});
