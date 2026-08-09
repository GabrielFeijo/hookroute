import { ObservabilityService } from './observability.service';

describe('ObservabilityService', () => {
    const createPrisma = () => ({
        $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
        webhookEvent: {
            groupBy: jest.fn().mockResolvedValue([{ status: 'delivered', _count: { status: 2 } }]),
            count: jest.fn().mockResolvedValue(2),
        },
    });

    const createQueueService = () => ({
        getQueueMetrics: jest.fn().mockResolvedValue({ 'webhook-events': { waiting: 0 } }),
    });

    it('returns healthy status when dependencies respond', async () => {
        const prisma = createPrisma();
        const queueService = createQueueService();
        const service = new ObservabilityService(prisma as any, queueService as any);

        await expect(service.health()).resolves.toEqual(
            expect.objectContaining({
                status: 'ok',
                checks: {
                    database: { status: 'up' },
                    queues: { status: 'up' },
                },
            }),
        );

        expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
        expect(Array.from(prisma.$queryRaw.mock.calls[0][0])).toEqual(['SELECT 1']);
        expect(queueService.getQueueMetrics).toHaveBeenCalledTimes(1);
    });

    it('returns degraded health when the database fails', async () => {
        const prisma = createPrisma();
        prisma.$queryRaw.mockRejectedValue(new Error('database offline'));
        const queueService = createQueueService();
        const service = new ObservabilityService(prisma as any, queueService as any);

        await expect(service.health()).resolves.toEqual(
            expect.objectContaining({
                status: 'degraded',
                checks: expect.objectContaining({
                    database: expect.objectContaining({ status: 'down', message: 'database offline' }),
                    queues: { status: 'up' },
                }),
            }),
        );
    });

    it('returns degraded health when queue metrics fail', async () => {
        const prisma = createPrisma();
        const queueService = createQueueService();
        queueService.getQueueMetrics.mockRejectedValue(new Error('redis offline'));
        const service = new ObservabilityService(prisma as any, queueService as any);

        await expect(service.health()).resolves.toEqual(
            expect.objectContaining({
                status: 'degraded',
                checks: expect.objectContaining({
                    database: { status: 'up' },
                    queues: expect.objectContaining({ status: 'down', message: 'redis offline' }),
                }),
            }),
        );
    });

    it('reports unknown failure messages for non-error dependency rejections', async () => {
        const prisma = createPrisma();
        prisma.$queryRaw.mockRejectedValue('offline');
        const queueService = createQueueService();
        const service = new ObservabilityService(prisma as any, queueService as any);

        await expect(service.health()).resolves.toEqual(
            expect.objectContaining({
                status: 'degraded',
                checks: expect.objectContaining({
                    database: expect.objectContaining({ status: 'down', message: 'Unknown failure' }),
                }),
            }),
        );
    });

    it('returns queue and event metrics', async () => {
        const prisma = createPrisma();
        prisma.webhookEvent.groupBy.mockResolvedValue([
            { status: 'delivered', _count: { status: 2 } },
            { status: 'dead_lettered', _count: { status: 1 } },
        ]);
        prisma.webhookEvent.count.mockResolvedValue(3);
        const queueService = {
            getQueueMetrics: jest.fn().mockResolvedValue({ 'webhook-events': { waiting: 1 } }),
        };
        const service = new ObservabilityService(prisma as any, queueService as any);

        await expect(service.metrics()).resolves.toEqual(
            expect.objectContaining({
                queues: { 'webhook-events': { waiting: 1 } },
                events: {
                    total: 3,
                    byStatus: {
                        delivered: 2,
                        dead_lettered: 1,
                    },
                },
            }),
        );

        expect(prisma.webhookEvent.groupBy).toHaveBeenCalledWith({
            by: ['status'],
            _count: { status: true },
        });
        expect(prisma.webhookEvent.count).toHaveBeenCalledWith();
    });
});
