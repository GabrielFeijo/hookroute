import { WebhookEventStatus } from '../../domain/enums';
import { ListEventsQueryDto } from './dto/list-events-query.dto';
import type { EventAuditService } from './event-audit.service';
import type { EventReplayService } from './event-replay.service';
import { EventsController } from './events.controller';

describe('EventsController', () => {
    it('keeps query DTO metadata available for runtime validation', () => {
        const [queryType] = Reflect.getMetadata('design:paramtypes', EventsController.prototype, 'list');

        expect(queryType).toBe(ListEventsQueryDto);
    });

    it('lists events through the audit service', async () => {
        const eventAuditService = {
            listEvents: jest.fn().mockResolvedValue({ total: 0, limit: 25, offset: 0, items: [] }),
        };
        const eventReplayService = { replay: jest.fn() };
        const controller = new EventsController(
            eventAuditService as unknown as EventAuditService,
            eventReplayService as unknown as EventReplayService,
        );

        await expect(controller.list({ status: WebhookEventStatus.DELIVERED })).resolves.toEqual(
            expect.objectContaining({ total: 0 }),
        );
        expect(eventAuditService.listEvents).toHaveBeenCalledWith({ status: WebhookEventStatus.DELIVERED });
    });

    it('lists failure events with failureOnly enabled', async () => {
        const eventAuditService = {
            listEvents: jest.fn().mockResolvedValue({ total: 1, limit: 25, offset: 0, items: [] }),
        };
        const eventReplayService = { replay: jest.fn() };
        const controller = new EventsController(
            eventAuditService as unknown as EventAuditService,
            eventReplayService as unknown as EventReplayService,
        );

        await controller.listFailures({ status: WebhookEventStatus.DELIVERED, limit: 10 });

        expect(eventAuditService.listEvents).toHaveBeenCalledWith({
            status: undefined,
            limit: 10,
            failureOnly: true,
        });
    });

    it('queues a replay through the replay service', async () => {
        const eventAuditService = { getEventById: jest.fn() };
        const replayResult = { replayed: true, eventId: 'event-1' };
        const eventReplayService = { replay: jest.fn().mockResolvedValue(replayResult) };
        const controller = new EventsController(
            eventAuditService as unknown as EventAuditService,
            eventReplayService as unknown as EventReplayService,
        );

        await expect(controller.replay('event-1')).resolves.toBe(replayResult);
        expect(eventReplayService.replay).toHaveBeenCalledWith('event-1');
        expect(eventAuditService.getEventById).not.toHaveBeenCalled();
    });

    it('returns an event by id', async () => {
        const event = { id: 'event-1' };
        const eventAuditService = {
            getEventById: jest.fn().mockResolvedValue(event),
        };
        const eventReplayService = { replay: jest.fn() };
        const controller = new EventsController(
            eventAuditService as unknown as EventAuditService,
            eventReplayService as unknown as EventReplayService,
        );

        await expect(controller.getById('event-1')).resolves.toBe(event);
    });

    it('throws 404 when an event does not exist', async () => {
        const eventAuditService = {
            getEventById: jest.fn().mockResolvedValue(null),
        };
        const eventReplayService = { replay: jest.fn() };
        const controller = new EventsController(
            eventAuditService as unknown as EventAuditService,
            eventReplayService as unknown as EventReplayService,
        );

        await expect(controller.getById('missing')).rejects.toThrow('Event not found.');
    });
});
