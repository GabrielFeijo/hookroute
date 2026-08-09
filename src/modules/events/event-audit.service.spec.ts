import { Logger } from '@nestjs/common';
import { EventAuditService } from './event-audit.service';

describe('EventAuditService', () => {
    const createPrisma = () => ({
        $transaction: jest.fn(),
        webhookEvent: {
            count: jest.fn(),
            findMany: jest.fn(),
            findUnique: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
        },
    });

    const payload = {
        eventType: 'order.created',
        data: { id: 'abc-123' },
        receivedAt: '2026-07-18T00:00:00.000Z',
        source: 'ingestion-api',
        idempotencyKey: 'evt_123',
    };

    it('lists events with filters and pagination', async () => {
        const prisma = createPrisma();
        prisma.$transaction.mockResolvedValue([
            1,
            [
                {
                    id: 'event-1',
                    eventType: 'order.created',
                    provider: 'ingestion-api',
                    jobId: 'job-1',
                    status: 'delivered',
                    payload: { id: 'abc-123' },
                    lastError: null,
                    createdAt: new Date('2026-07-18T00:00:00.000Z'),
                    updatedAt: new Date('2026-07-18T00:00:01.000Z'),
                },
            ],
        ]);
        prisma.webhookEvent.count.mockReturnValue('count-query');
        prisma.webhookEvent.findMany.mockReturnValue('find-query');
        const service = new EventAuditService(prisma as any);

        await expect(
            service.listEvents({ status: 'delivered', eventType: 'order.created', limit: 10, offset: 5 }),
        ).resolves.toEqual(
            expect.objectContaining({
                total: 1,
                limit: 10,
                offset: 5,
            }),
        );

        expect(prisma.webhookEvent.count).toHaveBeenCalledWith({
            where: { eventType: 'order.created', status: 'delivered' },
        });
        expect(prisma.webhookEvent.findMany).toHaveBeenCalledWith({
            where: { eventType: 'order.created', status: 'delivered' },
            orderBy: { createdAt: 'desc' },
            take: 10,
            skip: 5,
        });
    });

    it('lists only failed lifecycle states when requested', async () => {
        const prisma = createPrisma();
        prisma.$transaction.mockResolvedValue([0, []]);
        prisma.webhookEvent.count.mockReturnValue('count-query');
        prisma.webhookEvent.findMany.mockReturnValue('find-query');
        const service = new EventAuditService(prisma as any);

        await service.listEvents({ failureOnly: true });

        expect(prisma.webhookEvent.count).toHaveBeenCalledWith({
            where: { status: { in: ['failed', 'dead_lettered'] } },
        });
    });

    it('uses default pagination and supports jobId filters', async () => {
        const prisma = createPrisma();
        prisma.$transaction.mockResolvedValue([0, []]);
        prisma.webhookEvent.count.mockReturnValue('count-query');
        prisma.webhookEvent.findMany.mockReturnValue('find-query');
        const service = new EventAuditService(prisma as any);

        await expect(service.listEvents({ jobId: 'job-1' })).resolves.toEqual({
            total: 0,
            limit: 25,
            offset: 0,
            items: [],
        });

        expect(prisma.webhookEvent.findMany).toHaveBeenCalledWith({
            where: { jobId: 'job-1' },
            orderBy: { createdAt: 'desc' },
            take: 25,
            skip: 0,
        });
    });

    it('looks up events by id and idempotency key', async () => {
        const prisma = createPrisma();
        prisma.webhookEvent.findUnique
            .mockResolvedValueOnce({ id: 'event-1' })
            .mockResolvedValueOnce({ id: 'event-2' });
        const service = new EventAuditService(prisma as any);

        await expect(service.getEventById('event-1')).resolves.toEqual({ id: 'event-1' });
        await expect(service.getEventByIdempotencyKey('evt_123')).resolves.toEqual({ id: 'event-2' });
        await expect(service.getEventByIdempotencyKey(undefined)).resolves.toBeUndefined();

        expect(prisma.webhookEvent.findUnique).toHaveBeenCalledWith({ where: { id: 'event-1' } });
        expect(prisma.webhookEvent.findUnique).toHaveBeenLastCalledWith({ where: { idempotencyKey: 'evt_123' } });
    });

    it('records received events with provider, idempotency and serialized payload', async () => {
        const prisma = createPrisma();
        prisma.webhookEvent.create.mockResolvedValue({ id: 'event-1' });
        const service = new EventAuditService(prisma as any);

        await expect(service.recordReceived(payload)).resolves.toEqual({ event: { id: 'event-1' }, created: true });

        expect(prisma.webhookEvent.create).toHaveBeenCalledWith({
            data: {
                eventType: 'order.created',
                provider: 'ingestion-api',
                idempotencyKey: 'evt_123',
                status: 'received',
                payload,
            },
        });
    });

    it('propagates recordReceived persistence failures', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const prisma = createPrisma();
        prisma.webhookEvent.create.mockRejectedValue(new Error('database offline'));
        const service = new EventAuditService(prisma as any);

        await expect(service.recordReceived(payload)).rejects.toThrow('database offline');
        expect(prisma.webhookEvent.findUnique).not.toHaveBeenCalled();
        expect(loggerSpy).toHaveBeenCalledWith('Failed to persist webhook audit status received: database offline');
        loggerSpy.mockRestore();
    });

    it.each([null, undefined, 'database offline', 503, {}, { code: 'P2024' }, { code: null }])(
        'does not treat a non-P2002 persistence failure as an idempotency race %#',
        async (failure) => {
            const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
            const prisma = createPrisma();
            prisma.webhookEvent.create.mockRejectedValue(failure);
            const service = new EventAuditService(prisma as any);

            await expect(service.recordReceived(payload)).rejects.toBe(failure);
            expect(prisma.webhookEvent.findUnique).not.toHaveBeenCalled();
            loggerSpy.mockRestore();
        },
    );

    it('does not perform idempotency recovery when the payload has no idempotency key', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const prisma = createPrisma();
        const conflict = { code: 'P2002' };
        prisma.webhookEvent.create.mockRejectedValue(conflict);
        const service = new EventAuditService(prisma as any);

        await expect(service.recordReceived({ ...payload, idempotencyKey: undefined })).rejects.toBe(conflict);
        expect(prisma.webhookEvent.findUnique).not.toHaveBeenCalled();
        loggerSpy.mockRestore();
    });

    it('returns the existing event after an idempotency race', async () => {
        const prisma = createPrisma();
        const existingEvent = { id: 'event-1', idempotencyKey: 'evt_123' };
        prisma.webhookEvent.create.mockRejectedValue({ code: 'P2002' });
        prisma.webhookEvent.findUnique.mockResolvedValue(existingEvent);
        const service = new EventAuditService(prisma as any);

        await expect(service.recordReceived(payload)).resolves.toEqual({ event: existingEvent, created: false });
        expect(prisma.webhookEvent.findUnique).toHaveBeenCalledWith({ where: { idempotencyKey: 'evt_123' } });
    });

    it('propagates an idempotency conflict when the winning event cannot be read', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const prisma = createPrisma();
        const conflict = { code: 'P2002' };
        prisma.webhookEvent.create.mockRejectedValue(conflict);
        prisma.webhookEvent.findUnique.mockResolvedValue(null);
        const service = new EventAuditService(prisma as any);

        await expect(service.recordReceived(payload)).rejects.toBe(conflict);
        expect(loggerSpy).toHaveBeenCalled();
        loggerSpy.mockRestore();
    });

    it('marks queued events with undefined job id when queue did not return one', async () => {
        const prisma = createPrisma();
        prisma.webhookEvent.update.mockResolvedValue({ id: 'event-1' });
        const service = new EventAuditService(prisma as any);

        await service.markQueued('event-1', undefined, payload);

        expect(prisma.webhookEvent.update).toHaveBeenCalledWith({
            where: { id: 'event-1' },
            data: {
                status: 'queued',
                jobId: undefined,
                payload: {
                    ...payload,
                    auditEventId: 'event-1',
                    jobId: null,
                },
            },
        });
    });

    it('marks queued events with job id and audit payload', async () => {
        const prisma = createPrisma();
        prisma.webhookEvent.update.mockResolvedValue({ id: 'event-1' });
        const service = new EventAuditService(prisma as any);

        await service.markQueued('event-1', 42, payload);

        expect(prisma.webhookEvent.update).toHaveBeenCalledWith({
            where: { id: 'event-1' },
            data: {
                status: 'queued',
                jobId: '42',
                payload: {
                    ...payload,
                    auditEventId: 'event-1',
                    jobId: 42,
                },
            },
        });
    });

    it('ignores lifecycle updates without an event id', async () => {
        const prisma = createPrisma();
        const service = new EventAuditService(prisma as any);

        await service.markQueued(undefined, 'job-1', payload);
        await service.markProcessing(undefined);

        expect(prisma.webhookEvent.update).not.toHaveBeenCalled();
    });

    it('persists processing, delivered and failure lifecycle states', async () => {
        const prisma = createPrisma();
        prisma.webhookEvent.update.mockResolvedValue({ id: 'event-1' });
        const service = new EventAuditService(prisma as any);

        await service.markProcessing('event-1');
        await service.markDelivered('event-1');
        await service.markFailed('event-1', new Error('temporary failure'));
        await service.markDeadLettered('event-1', new Error('permanent failure'));

        expect(prisma.webhookEvent.update).toHaveBeenNthCalledWith(1, {
            where: { id: 'event-1' },
            data: { status: 'processing' },
        });
        expect(prisma.webhookEvent.update).toHaveBeenNthCalledWith(2, {
            where: { id: 'event-1' },
            data: { status: 'delivered', lastError: null },
        });
        expect(prisma.webhookEvent.update).toHaveBeenNthCalledWith(3, {
            where: { id: 'event-1' },
            data: { status: 'failed', lastError: 'temporary failure' },
        });
        expect(prisma.webhookEvent.update).toHaveBeenNthCalledWith(4, {
            where: { id: 'event-1' },
            data: { status: 'dead_lettered', lastError: 'permanent failure' },
        });
    });

    it('swallows lifecycle update persistence errors', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const prisma = createPrisma();
        prisma.webhookEvent.update.mockRejectedValue(new Error('database offline'));
        const service = new EventAuditService(prisma as any);

        await expect(service.markProcessing('event-1')).resolves.toBeUndefined();
        expect(loggerSpy).toHaveBeenCalledWith('Failed to persist webhook audit status processing: database offline');
        loggerSpy.mockRestore();
    });

    it('logs unknown persistence errors when the thrown value is not an Error', async () => {
        const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const prisma = createPrisma();
        prisma.webhookEvent.update.mockRejectedValue('offline');
        const service = new EventAuditService(prisma as any);

        await service.markProcessing('event-1');

        expect(loggerSpy).toHaveBeenCalledWith(
            'Failed to persist webhook audit status processing: Unknown persistence error',
        );
        loggerSpy.mockRestore();
    });
});
