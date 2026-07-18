import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EventReplayService } from './event-replay.service';

describe('EventReplayService', () => {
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

        await expect(service.replay('event-1')).resolves.toEqual(
            expect.objectContaining({
                replayed: true,
                eventId: 'event-1',
                jobId: 'job-1',
                jobName: 'webhook-event',
                statusCode: 202,
                payload: expect.objectContaining({
                    eventType: 'order.created',
                    data: { id: 'abc-123' },
                    source: 'ingestion-api',
                    auditEventId: 'event-1',
                    idempotencyKey: 'evt_123',
                }),
            }),
        );
        expect(queueService.enqueue).toHaveBeenCalledWith(
            'webhook-event',
            expect.objectContaining({ eventType: 'order.created', auditEventId: 'event-1' }),
        );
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
            payload: { eventType: 'order.created', data: { id: 'abc-123' } },
        });

        await expect(service.replay('event-1')).resolves.toEqual(
            expect.objectContaining({
                payload: expect.objectContaining({ source: 'event-replay' }),
            }),
        );
    });

    it('throws 404 when the event does not exist', async () => {
        const { service, eventAuditService, queueService } = createServices();
        eventAuditService.getEventById.mockResolvedValue(null);

        await expect(service.replay('missing')).rejects.toThrow(NotFoundException);
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.markQueued).not.toHaveBeenCalled();
    });

    it.each([
        null,
        [],
        { eventType: '', data: {} },
        { eventType: 'order.created', data: [] },
        { eventType: 'order.created' },
    ])('rejects non-replayable stored payload %#', async (payload) => {
        const { service, eventAuditService, queueService } = createServices();
        eventAuditService.getEventById.mockResolvedValue({ id: 'event-1', payload });

        await expect(service.replay('event-1')).rejects.toThrow(BadRequestException);
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.markQueued).not.toHaveBeenCalled();
    });
});
