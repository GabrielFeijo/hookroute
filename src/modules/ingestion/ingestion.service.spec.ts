import { BadRequestException } from '@nestjs/common';
import { IngestionService } from './ingestion.service';

describe('IngestionService', () => {
    const createQueueService = () => ({
        enqueue: jest.fn().mockResolvedValue({ queued: true, jobId: 'job-1' }),
    });

    const createEventAuditService = () => ({
        recordReceived: jest.fn().mockResolvedValue({
            created: true,
            event: { id: 'event-1', jobId: null, payload: { eventType: 'order.created' } },
        }),
        markQueued: jest.fn().mockResolvedValue(undefined),
    });

    it('queues valid payloads and rejects invalid payloads', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(service.ingest({ eventType: 'order.created', data: { id: 'abc-123' } })).resolves.toEqual(
            expect.objectContaining({
                accepted: true,
                duplicate: false,
                statusCode: 202,
                message: 'Payload received and queued for downstream processing.',
                eventId: 'event-1',
                jobId: 'job-1',
                payload: expect.objectContaining({ auditEventId: 'event-1' }),
            }),
        );

        expect(queueService.enqueue).toHaveBeenCalledWith(
            'webhook-event',
            expect.objectContaining({ eventType: 'order.created', auditEventId: 'event-1' }),
            { jobId: 'event-1' },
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
            recordReceived: jest.fn().mockResolvedValue({
                created: false,
                event: {
                    id: 'event-1',
                    jobId: 'job-1',
                    payload: { eventType: 'order.created' },
                },
            }),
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
                message: 'Payload already received. Returning existing event without queuing a duplicate job.',
            }),
        );

        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.recordReceived).toHaveBeenCalledWith(
            expect.objectContaining({ idempotencyKey: 'evt_123' }),
        );
        expect(eventAuditService.markQueued).not.toHaveBeenCalled();
    });

    it('does not queue payloads when audit creation is unavailable', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        eventAuditService.recordReceived.mockRejectedValue(new Error('database offline'));
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(service.ingest({ eventType: 'order.created', data: { id: 'abc-123' } })).rejects.toThrow(
            'database offline',
        );
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.markQueued).not.toHaveBeenCalled();
    });

    it('recovers an idempotent event persisted before its queue publication', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        eventAuditService.recordReceived.mockResolvedValue({
            created: false,
            event: {
                id: 'event-1',
                jobId: null,
                payload: {
                    eventType: 'order.created',
                    data: { id: 'persisted' },
                    receivedAt: '2026-07-18T00:00:00.000Z',
                    source: 'ingestion-api',
                    idempotencyKey: 'evt_123',
                },
            },
        });
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(
            service.ingest({ eventId: 'evt_123', eventType: 'order.created', data: { id: 'abc-123' } }),
        ).resolves.toEqual(expect.objectContaining({ duplicate: true, eventId: 'event-1', jobId: 'job-1' }));

        expect(queueService.enqueue).toHaveBeenCalledWith('webhook-event', expect.any(Object), {
            jobId: 'event-1',
        });
        expect(queueService.enqueue).toHaveBeenCalledWith(
            'webhook-event',
            expect.objectContaining({ data: { id: 'persisted' } }),
            { jobId: 'event-1' },
        );
    });

    it.each([
        null,
        'invalid',
        [],
        {},
        { eventType: 'order.created', data: null, receivedAt: '2026-07-18T00:00:00.000Z', source: 'ingestion-api' },
        {
            eventType: 'order.created',
            data: 'invalid',
            receivedAt: '2026-07-18T00:00:00.000Z',
            source: 'ingestion-api',
        },
        { eventType: 'order.created', data: [], receivedAt: '2026-07-18T00:00:00.000Z', source: 'ingestion-api' },
        { eventType: 'order.created', data: {}, source: 'ingestion-api' },
        { eventType: 'order.created', data: {}, receivedAt: '2026-07-18T00:00:00.000Z' },
        {
            eventType: 'order.created',
            data: {},
            receivedAt: '2026-07-18T00:00:00.000Z',
            source: 'ingestion-api',
        },
    ])('rejects recovery when an existing event contains invalid stored payload %#', async (storedPayload) => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        eventAuditService.recordReceived.mockResolvedValue({
            created: false,
            event: { id: 'event-1', jobId: null, payload: storedPayload },
        });
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(
            service.ingest({ eventId: 'evt_123', eventType: 'order.created', data: { id: 'new' } }),
        ).rejects.toThrow('Stored webhook payload is invalid.');
        expect(queueService.enqueue).not.toHaveBeenCalled();
    });

    it('propagates eventId as idempotency key for new events', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await service.ingest({ eventId: 'evt_123', eventType: 'order.created', data: { id: 'abc-123' } });

        expect(eventAuditService.recordReceived).toHaveBeenCalledWith(
            expect.objectContaining({ idempotencyKey: 'evt_123', source: 'ingestion-api' }),
        );
        expect(queueService.enqueue).toHaveBeenCalledWith(
            'webhook-event',
            expect.objectContaining({ idempotencyKey: 'evt_123', auditEventId: 'event-1' }),
            { jobId: 'event-1' },
        );
    });

    it.each([
        [undefined, 'Payload must be a JSON object.'],
        [null, 'Payload must be a JSON object.'],
        [[], 'Payload must be a JSON object.'],
        ['raw-payload', 'Payload must be a JSON object.'],
        [42, 'Payload must be a JSON object.'],
        [{ eventType: 'order.created', data: [] }, 'Payload must contain a data object.'],
        [{ eventType: 'order.created', data: 'raw-data' }, 'Payload must contain a data object.'],
        [{ eventType: 'order.created' }, 'Payload must contain a data object.'],
        [{ eventType: '   ', data: {} }, 'Payload must contain a non-empty eventType.'],
        [{ eventType: 123, data: {} }, 'Payload must contain a non-empty eventType.'],
        [{ eventId: '', eventType: 'order.created', data: {} }, 'eventId must be a non-empty string when provided.'],
        [{ eventId: '   ', eventType: 'order.created', data: {} }, 'eventId must be a non-empty string when provided.'],
        [{ eventId: 123, eventType: 'order.created', data: {} }, 'eventId must be a non-empty string when provided.'],
    ])('rejects malformed payload %#', async (payload, expectedMessage) => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const service = new IngestionService(queueService as any, eventAuditService as any);

        await expect(service.ingest(payload)).rejects.toThrow(expectedMessage);
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.recordReceived).not.toHaveBeenCalled();
    });
});
