import { BadRequestException } from '@nestjs/common';
import { IngestionService } from './ingestion.service';

describe('IngestionService', () => {
    const createQueueService = () => ({
        enqueue: jest.fn().mockResolvedValue({ queued: true, jobId: 'job-1' }),
    });

    const createEventAuditService = () => ({
        getEventByIdempotencyKey: jest.fn().mockResolvedValue(undefined),
        recordReceived: jest.fn().mockResolvedValue({ id: 'event-1' }),
        markQueued: jest.fn().mockResolvedValue(undefined),
    });

    it('queues valid payloads and rejects invalid payloads', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(
            service.ingest({ eventType: 'order.created', data: { id: 'abc-123' } }),
        ).resolves.toEqual(
            expect.objectContaining({
                accepted: true,
                duplicate: false,
                statusCode: 202,
                eventId: 'event-1',
                jobId: 'job-1',
                payload: expect.objectContaining({ auditEventId: 'event-1' }),
            }),
        );

        expect(eventAuditService.getEventByIdempotencyKey).toHaveBeenCalledWith(undefined);
        expect(queueService.enqueue).toHaveBeenCalledWith(
            'webhook-event',
            expect.objectContaining({ eventType: 'order.created', auditEventId: 'event-1' }),
        );
        expect(eventAuditService.recordReceived).toHaveBeenCalledWith(
            expect.objectContaining({
                eventType: 'order.created',
                data: { id: 'abc-123' },
                source: 'ingestion-api',
                idempotencyKey: undefined,
            }),
        );
        expect(eventAuditService.markQueued).toHaveBeenCalledWith(
            'event-1',
            'job-1',
            expect.objectContaining({ eventType: 'order.created' }),
        );

        await expect(service.ingest({ data: {} } as any)).rejects.toThrow(BadRequestException);
    });

    it('returns existing event without queuing a duplicate job', async () => {
        const queueService = { enqueue: jest.fn() };
        const eventAuditService = {
            getEventByIdempotencyKey: jest.fn().mockResolvedValue({
                id: 'event-1',
                jobId: 'job-1',
                payload: { eventType: 'order.created' },
            }),
            recordReceived: jest.fn(),
            markQueued: jest.fn(),
        };
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(
            service.ingest({ eventId: 'evt_123', eventType: 'order.created', data: { id: 'abc-123' } }),
        ).resolves.toEqual(
            expect.objectContaining({
                accepted: true,
                duplicate: true,
                eventId: 'event-1',
                jobId: 'job-1',
            }),
        );

        expect(eventAuditService.getEventByIdempotencyKey).toHaveBeenCalledWith('evt_123');
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.recordReceived).not.toHaveBeenCalled();
        expect(eventAuditService.markQueued).not.toHaveBeenCalled();
    });

    it('queues payloads even when audit creation is unavailable', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        eventAuditService.recordReceived.mockResolvedValue(undefined);
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(service.ingest({ eventType: 'order.created', data: { id: 'abc-123' } })).resolves.toEqual(
            expect.objectContaining({
                accepted: true,
                eventId: undefined,
                payload: expect.objectContaining({ auditEventId: undefined }),
            }),
        );
        expect(eventAuditService.markQueued).toHaveBeenCalledWith(
            undefined,
            'job-1',
            expect.objectContaining({ eventType: 'order.created' }),
        );
    });

    it('propagates eventId as idempotency key for new events', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await service.ingest({ eventId: 'evt_123', eventType: 'order.created', data: { id: 'abc-123' } });

        expect(eventAuditService.getEventByIdempotencyKey).toHaveBeenCalledWith('evt_123');
        expect(eventAuditService.recordReceived).toHaveBeenCalledWith(
            expect.objectContaining({ idempotencyKey: 'evt_123', source: 'ingestion-api' }),
        );
        expect(queueService.enqueue).toHaveBeenCalledWith(
            'webhook-event',
            expect.objectContaining({ idempotencyKey: 'evt_123', auditEventId: 'event-1' }),
        );
    });

    it.each([
        undefined,
        null,
        [],
        'raw-payload',
        42,
        { eventType: 'order.created', data: [] },
        { eventType: 'order.created', data: 'raw-data' },
        { eventType: 'order.created' },
        { eventType: '   ', data: {} },
        { eventType: 123, data: {} },
        { eventId: '', eventType: 'order.created', data: {} },
        { eventId: '   ', eventType: 'order.created', data: {} },
        { eventId: 123, eventType: 'order.created', data: {} },
    ])('rejects malformed payload %#', async (payload) => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(service.ingest(payload)).rejects.toThrow(BadRequestException);
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.getEventByIdempotencyKey).not.toHaveBeenCalled();
    });
});
