import { EventReplayService } from './event-replay.service';

describe('EventReplayService', () => {
    afterEach(() => {
        jest.useRealTimers();
    });
    const createServices = () => {
        const eventAuditService = {
            getEventById: jest.fn(),
            markQueued: jest.fn().mockResolvedValue(undefined),
        };
        const queueService = {
            enqueue: jest.fn().mockResolvedValue({ queued: true, jobId: 'job-1', jobName: 'webhook-event' }),
        };
        const service = new EventReplayService(eventAuditService as any, queueService as any);

        return { service, eventAuditService, queueService };
    };

    it('reenqueues a stored event and marks it as queued', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        const { service, eventAuditService, queueService } = createServices();
        eventAuditService.getEventById.mockResolvedValue({
            id: 'event-1',
            payload: {
                eventType: 'order.created',
                data: { id: 'abc-123' },
                source: 'ingestion-api',
                idempotencyKey: 'evt_123',
            },
        });

        await expect(service.replay('event-1')).resolves.toEqual({
            replayed: true,
            eventId: 'event-1',
            jobId: 'job-1',
            jobName: 'webhook-event',
            statusCode: 202,
            message: 'Event replay queued for downstream processing.',
        });
        expect(queueService.enqueue).toHaveBeenCalledWith('webhook-event', {
            eventType: 'order.created',
            data: { id: 'abc-123' },
            receivedAt: '2026-07-18T00:00:01.000Z',
            source: 'ingestion-api',
            auditEventId: 'event-1',
            idempotencyKey: 'evt_123',
        });
        expect(eventAuditService.markQueued).toHaveBeenCalledWith(
            'event-1',
            'job-1',
            expect.objectContaining({ eventType: 'order.created', auditEventId: 'event-1' }),
        );
    });

    it('uses event-replay as source when the stored payload has no source', async () => {
        const { service, eventAuditService } = createServices();
        eventAuditService.getEventById.mockResolvedValue({
            id: 'event-1',
            payload: { eventType: 'order.created', data: { id: 'abc-123' }, idempotencyKey: 123 },
        });

        await service.replay('event-1');

        expect(eventAuditService.markQueued).toHaveBeenCalledWith(
            'event-1',
            'job-1',
            expect.objectContaining({ source: 'event-replay', idempotencyKey: undefined }),
        );
    });

    it('throws 404 when the event does not exist', async () => {
        const { service, eventAuditService, queueService } = createServices();
        eventAuditService.getEventById.mockResolvedValue(null);

        await expect(service.replay('missing')).rejects.toThrow('Event not found.');
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.markQueued).not.toHaveBeenCalled();
    });

    it.each([
        [null, 'Stored event payload cannot be replayed.'],
        ['invalid', 'Stored event payload cannot be replayed.'],
        [[], 'Stored event payload cannot be replayed.'],
        [{}, 'Stored event payload must contain a non-empty eventType.'],
        [{ eventType: '', data: {} }, 'Stored event payload must contain a non-empty eventType.'],
        [{ eventType: '   ', data: {} }, 'Stored event payload must contain a non-empty eventType.'],
        [{ eventType: 42, data: {} }, 'Stored event payload must contain a non-empty eventType.'],
        [{ eventType: 'order.created', data: null }, 'Stored event payload must contain a data object.'],
        [{ eventType: 'order.created', data: 'invalid' }, 'Stored event payload must contain a data object.'],
        [{ eventType: 'order.created', data: [] }, 'Stored event payload must contain a data object.'],
        [{ eventType: 'order.created' }, 'Stored event payload must contain a data object.'],
    ])('rejects non-replayable stored payload %#', async (payload, expectedMessage) => {
        const { service, eventAuditService, queueService } = createServices();
        eventAuditService.getEventById.mockResolvedValue({ id: 'event-1', payload });

        await expect(service.replay('event-1')).rejects.toThrow(expectedMessage);
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.markQueued).not.toHaveBeenCalled();
    });
});
