import { propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { getLogContext, runWithLogContext } from '../../common/context/request-context';
import type { StructuredLogger } from '../../common/logger/structured.logger';
import { JobName, QueueName } from '../../domain/enums';
import type { QueueService } from '../queue/queue.service';
import type { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';
import type { EventAuditService } from './event-audit.service';
import { EventReplayService } from './event-replay.service';

describe('EventReplayService', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    const createServices = () => {
        const eventAuditService = {
            getEventById: jest.fn(),
            markQueued: jest.fn().mockResolvedValue(undefined),
        };
        const queueService = {
            enqueue: jest.fn().mockResolvedValue({
                queued: true,
                jobId: 'job-1',
                jobName: JobName.WEBHOOK_EVENT,
            }),
        };
        const metrics = { replayRequested: jest.fn() };
        const logger = { info: jest.fn() };
        const service = new EventReplayService(
            eventAuditService as unknown as EventAuditService,
            queueService as unknown as QueueService,
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

        return { service, eventAuditService, queueService, metrics, logger };
    };

    it('reenqueues a stored event with PRODUCER span, traceparent, correlationId, metric, and structured log', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        const setAttribute = jest.fn();
        const recordException = jest.fn();
        const setStatus = jest.fn();
        const end = jest.fn();
        const startActiveSpan = jest.fn((_name, _opts, fn) => fn({ setAttribute, recordException, setStatus, end }));
        jest.spyOn(trace, 'getTracer').mockReturnValue({
            startActiveSpan,
        } as unknown as ReturnType<typeof trace.getTracer>);
        jest.spyOn(propagation, 'inject').mockImplementation((_ctx, carrier) => {
            (carrier as Record<string, string>).traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
        });

        const { service, eventAuditService, queueService, metrics, logger } = createServices();
        eventAuditService.getEventById.mockResolvedValue({
            id: 'event-1',
            correlationId: 'corr-db',
            payload: {
                eventType: 'order.created',
                data: { id: 'abc-123' },
                source: 'ingestion-api',
                idempotencyKey: 'evt_123',
            },
        });

        await runWithLogContext({}, async () => {
            await expect(service.replay('event-1')).resolves.toEqual({
                replayed: true,
                eventId: 'event-1',
                jobId: 'job-1',
                jobName: JobName.WEBHOOK_EVENT,
                statusCode: 202,
                message: 'Event replay queued for downstream processing.',
            });
            expect(getLogContext()).toMatchObject({ eventId: 'event-1', jobId: 'job-1' });
        });

        expect(startActiveSpan).toHaveBeenCalledWith(
            'enqueue webhook-event',
            {
                kind: SpanKind.PRODUCER,
                attributes: {
                    'messaging.system': 'bullmq',
                    'messaging.destination.name': QueueName.MAIN,
                    'messaging.operation.name': 'enqueue',
                    'peer.service': 'hookroute-worker',
                    'hookroute.event.id': 'event-1',
                    'hookroute.event.type': 'order.created',
                    'hookroute.replay': true,
                },
            },
            expect.any(Function),
        );
        expect(setAttribute).toHaveBeenCalledWith('messaging.message.id', 'job-1');
        expect(end).toHaveBeenCalledTimes(1);
        expect(queueService.enqueue).toHaveBeenCalledWith(JobName.WEBHOOK_EVENT, {
            eventType: 'order.created',
            data: { id: 'abc-123' },
            receivedAt: '2026-07-18T00:00:01.000Z',
            source: 'ingestion-api',
            auditEventId: 'event-1',
            idempotencyKey: 'evt_123',
            correlationId: 'corr-db',
            traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        });
        expect(eventAuditService.markQueued).toHaveBeenCalledWith(
            'event-1',
            'job-1',
            expect.objectContaining({
                eventType: 'order.created',
                auditEventId: 'event-1',
                correlationId: 'corr-db',
            }),
        );
        expect(metrics.replayRequested).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith('Webhook event replay queued', {
            code_function: 'EventReplayService.replay',
            eventType: 'order.created',
        });
    });

    it('uses event-replay fallback source, handles undefined jobId, and marks span ERROR on failure', async () => {
        const setAttribute = jest.fn();
        const recordException = jest.fn();
        const setStatus = jest.fn();
        const end = jest.fn();
        jest.spyOn(trace, 'getTracer').mockReturnValue({
            startActiveSpan: jest.fn((_name, _opts, fn) => fn({ setAttribute, recordException, setStatus, end })),
        } as unknown as ReturnType<typeof trace.getTracer>);

        const eventAuditService = {
            getEventById: jest.fn().mockResolvedValue({
                id: 'event-1',
                correlationId: null,
                payload: { eventType: 'order.created', data: { id: 'abc-123' }, idempotencyKey: 123 },
            }),
            markQueued: jest.fn().mockResolvedValue(undefined),
        };
        const queueService = {
            enqueue: jest
                .fn()
                .mockResolvedValueOnce({ queued: true, jobId: undefined, jobName: JobName.WEBHOOK_EVENT })
                .mockRejectedValueOnce(new Error('redis down'))
                .mockRejectedValueOnce('raw redis error'),
        };
        const service = new EventReplayService(
            eventAuditService as unknown as EventAuditService,
            queueService as unknown as QueueService,
        );

        await service.replay('event-1');
        expect(setAttribute).not.toHaveBeenCalled();
        expect(eventAuditService.markQueued).toHaveBeenCalledWith(
            'event-1',
            undefined,
            expect.objectContaining({ source: 'event-replay', idempotencyKey: undefined }),
        );

        await expect(service.replay('event-1', 'corr-override')).rejects.toThrow('redis down');
        expect(recordException).toHaveBeenCalledWith(expect.objectContaining({ message: 'redis down' }));
        expect(setStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR, message: 'redis down' });

        await expect(service.replay('event-1')).rejects.toBe('raw redis error');
        expect(setStatus).toHaveBeenLastCalledWith({ code: SpanStatusCode.ERROR });
        expect(end).toHaveBeenCalledTimes(3);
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
