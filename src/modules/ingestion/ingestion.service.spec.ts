import { BadRequestException } from '@nestjs/common';
import { propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { getLogContext, runWithLogContext } from '../../common/context/request-context';
import type { StructuredLogger } from '../../common/logger/structured.logger';
import { IngestionOutcome, JobName, QueueName } from '../../domain/enums';
import type { EventAuditService } from '../events/event-audit.service';
import type { QueueService } from '../queue/queue.service';
import type { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';
import { IngestionService } from './ingestion.service';

describe('IngestionService', () => {
    const createQueueService = () => ({
        enqueue: jest.fn().mockResolvedValue({ queued: true, jobId: 'job-1', jobName: JobName.WEBHOOK_EVENT }),
    });

    const createEventAuditService = () => ({
        recordReceived: jest.fn().mockResolvedValue({
            created: true,
            event: {
                id: 'event-1',
                eventType: 'order.created',
                jobId: null,
                payload: { eventType: 'order.created' },
            },
        }),
        markQueued: jest.fn().mockResolvedValue(undefined),
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('queues valid payloads with PRODUCER span, traceparent, correlationId, metrics, and structured logs', async () => {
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

        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const metrics = { ingested: jest.fn() };
        const logger = { info: jest.fn() };
        const service = new IngestionService(
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

        await runWithLogContext({ correlationId: 'corr-ctx' }, async () => {
            const response = await service.ingest({ eventType: 'order.created', data: { id: 'abc-123' } });
            expect(response).toEqual(
                expect.objectContaining({
                    accepted: true,
                    duplicate: false,
                    statusCode: 202,
                    message: 'Payload received and queued for downstream processing.',
                    eventId: 'event-1',
                    jobId: 'job-1',
                    payload: expect.objectContaining({
                        auditEventId: 'event-1',
                        correlationId: 'corr-ctx',
                        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                    }),
                }),
            );
            expect(getLogContext()).toMatchObject({
                correlationId: 'corr-ctx',
                eventId: 'event-1',
                jobId: 'job-1',
            });
        });

        expect(trace.getTracer).toHaveBeenCalledWith('hookroute');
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
                },
            },
            expect.any(Function),
        );
        expect(setAttribute).toHaveBeenCalledWith('messaging.message.id', 'job-1');
        expect(end).toHaveBeenCalledTimes(1);
        expect(queueService.enqueue).toHaveBeenCalledWith(
            JobName.WEBHOOK_EVENT,
            expect.objectContaining({
                eventType: 'order.created',
                auditEventId: 'event-1',
                correlationId: 'corr-ctx',
                traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
            }),
            { jobId: 'event-1' },
        );
        expect(eventAuditService.markQueued).toHaveBeenCalledWith(
            'event-1',
            'job-1',
            expect.objectContaining({ eventType: 'order.created', correlationId: 'corr-ctx' }),
        );
        expect(metrics.ingested).toHaveBeenCalledWith(false);
        expect(logger.info).toHaveBeenCalledWith('Webhook event accepted and queued', {
            code_function: 'IngestionService.ingest',
            outcome: IngestionOutcome.ACCEPTED,
            eventType: 'order.created',
        });

        await expect(service.ingest({ data: {} })).rejects.toThrow(BadRequestException);
    });

    it('returns existing event without queuing a duplicate job and records duplicate metric and log', async () => {
        const queueService = { enqueue: jest.fn() };
        const eventAuditService = {
            recordReceived: jest.fn().mockResolvedValue({
                created: false,
                event: {
                    id: 'event-1',
                    eventType: 'order.created',
                    jobId: 'job-1',
                    payload: { eventType: 'order.created' },
                },
            }),
            markQueued: jest.fn(),
        };
        const metrics = { ingested: jest.fn() };
        const logger = { info: jest.fn() };
        const service = new IngestionService(
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

        await runWithLogContext({}, async () => {
            await expect(
                service.ingest({ eventId: 'evt_123', eventType: 'order.created', data: { id: 'abc-123' } }, 'corr-arg'),
            ).resolves.toEqual(
                expect.objectContaining({
                    accepted: true,
                    duplicate: true,
                    eventId: 'event-1',
                    jobId: 'job-1',
                    message: 'Payload already received. Returning existing event without queuing a duplicate job.',
                }),
            );
            expect(getLogContext()).toMatchObject({ eventId: 'event-1', jobId: 'job-1' });
        });

        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.recordReceived).toHaveBeenCalledWith(
            expect.objectContaining({ idempotencyKey: 'evt_123', correlationId: 'corr-arg' }),
        );
        expect(eventAuditService.markQueued).not.toHaveBeenCalled();
        expect(metrics.ingested).toHaveBeenCalledWith(true);
        expect(logger.info).toHaveBeenCalledWith('Duplicate webhook ignored via idempotency key', {
            code_function: 'IngestionService.ingest',
            outcome: IngestionOutcome.DUPLICATE,
            eventType: 'order.created',
        });
    });

    it('marks PRODUCER span as ERROR and rethrows when queue publication fails', async () => {
        const setAttribute = jest.fn();
        const recordException = jest.fn();
        const setStatus = jest.fn();
        const end = jest.fn();
        jest.spyOn(trace, 'getTracer').mockReturnValue({
            startActiveSpan: jest.fn((_name, _opts, fn) => fn({ setAttribute, recordException, setStatus, end })),
        } as unknown as ReturnType<typeof trace.getTracer>);

        const queueService = {
            enqueue: jest.fn().mockRejectedValueOnce(new Error('redis down')).mockRejectedValueOnce('raw redis error'),
        };
        const eventAuditService = createEventAuditService();
        const service = new IngestionService(
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
        );

        await expect(service.ingest({ eventType: 'order.created', data: { id: '1' } })).rejects.toThrow('redis down');
        expect(recordException).toHaveBeenCalledWith(expect.objectContaining({ message: 'redis down' }));
        expect(setStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR, message: 'redis down' });
        expect(end).toHaveBeenCalledTimes(1);

        await expect(service.ingest({ eventType: 'order.created', data: { id: '2' } })).rejects.toBe('raw redis error');
        expect(setStatus).toHaveBeenLastCalledWith({ code: SpanStatusCode.ERROR });
        expect(end).toHaveBeenCalledTimes(2);
    });

    it('does not queue payloads when audit creation is unavailable and handles undefined jobId', async () => {
        const queueService = {
            enqueue: jest.fn().mockResolvedValue({ queued: true, jobId: undefined, jobName: JobName.WEBHOOK_EVENT }),
        };
        const eventAuditService = createEventAuditService();
        eventAuditService.recordReceived.mockRejectedValueOnce(new Error('database offline'));
        const service = new IngestionService(
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
        );

        await expect(service.ingest({ eventType: 'order.created', data: { id: 'abc-123' } })).rejects.toThrow(
            'database offline',
        );
        expect(queueService.enqueue).not.toHaveBeenCalled();

        await expect(service.ingest({ eventType: 'order.created', data: { id: 'abc-123' } })).resolves.toEqual(
            expect.objectContaining({ jobId: undefined }),
        );
    });

    it('recovers an idempotent event persisted before its queue publication and preserves stored correlationId', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const metrics = { ingested: jest.fn() };
        const logger = { info: jest.fn() };
        eventAuditService.recordReceived
            .mockResolvedValueOnce({
                created: false,
                event: {
                    id: 'event-1',
                    eventType: 'order.created',
                    jobId: null,
                    payload: {
                        eventType: 'order.created',
                        data: { id: 'persisted' },
                        receivedAt: '2026-07-18T00:00:00.000Z',
                        source: 'ingestion-api',
                        idempotencyKey: 'evt_123',
                        correlationId: 'corr-stored',
                    },
                },
            })
            .mockResolvedValueOnce({
                created: false,
                event: {
                    id: 'event-2',
                    eventType: 'order.created',
                    jobId: null,
                    payload: {
                        eventType: 'order.created',
                        data: { id: 'persisted-2' },
                        receivedAt: '2026-07-18T00:00:00.000Z',
                        source: 'ingestion-api',
                        idempotencyKey: 'evt_456',
                        correlationId: '',
                    },
                },
            });

        const service = new IngestionService(
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );

        await expect(
            service.ingest(
                { eventId: 'evt_123', eventType: 'order.created', data: { id: 'abc-123' } },
                'corr-fallback',
            ),
        ).resolves.toEqual(expect.objectContaining({ duplicate: true, eventId: 'event-1', jobId: 'job-1' }));

        expect(queueService.enqueue).toHaveBeenCalledWith(
            JobName.WEBHOOK_EVENT,
            expect.objectContaining({ data: { id: 'persisted' }, correlationId: 'corr-stored' }),
            { jobId: 'event-1' },
        );
        expect(metrics.ingested).toHaveBeenCalledWith(true);
        expect(logger.info).toHaveBeenCalledWith('Webhook event accepted and queued', {
            code_function: 'IngestionService.ingest',
            outcome: IngestionOutcome.DUPLICATE,
            eventType: 'order.created',
        });

        await service.ingest(
            { eventId: 'evt_456', eventType: 'order.created', data: { id: 'abc-456' } },
            'corr-fallback',
        );
        expect(queueService.enqueue).toHaveBeenLastCalledWith(
            JobName.WEBHOOK_EVENT,
            expect.objectContaining({ data: { id: 'persisted-2' }, correlationId: 'corr-fallback' }),
            { jobId: 'event-2' },
        );

        eventAuditService.recordReceived.mockResolvedValueOnce({
            created: false,
            event: {
                id: 'event-3',
                eventType: 'order.created',
                jobId: null,
                payload: {
                    eventType: 'order.created',
                    data: { id: 'persisted-3' },
                    receivedAt: '2026-07-18T00:00:00.000Z',
                    source: 'ingestion-api',
                    idempotencyKey: 'evt_789',
                },
            },
        });
        await service.ingest({ eventId: 'evt_789', eventType: 'order.created', data: { id: 'abc-789' } });
        const calls = queueService.enqueue.mock.calls;
        const lastQueuedPayload = calls[calls.length - 1]?.[1] as Record<string, unknown>;
        expect('correlationId' in lastQueuedPayload).toBe(false);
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
        const service = new IngestionService(
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
        );

        await expect(
            service.ingest({ eventId: 'evt_123', eventType: 'order.created', data: { id: 'new' } }),
        ).rejects.toThrow('Stored webhook payload is invalid.');
        expect(queueService.enqueue).not.toHaveBeenCalled();
    });

    it('propagates eventId as idempotency key for new events', async () => {
        const queueService = createQueueService();
        const eventAuditService = createEventAuditService();
        const service = new IngestionService(
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
        );

        await service.ingest({ eventId: 'evt_123', eventType: 'order.created', data: { id: 'abc-123' } });

        expect(eventAuditService.recordReceived).toHaveBeenCalledWith(
            expect.objectContaining({ idempotencyKey: 'evt_123', source: 'ingestion-api' }),
        );
        expect(queueService.enqueue).toHaveBeenCalledWith(
            JobName.WEBHOOK_EVENT,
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
        const service = new IngestionService(
            queueService as unknown as QueueService,
            eventAuditService as unknown as EventAuditService,
        );

        await expect(service.ingest(payload)).rejects.toThrow(expectedMessage);
        expect(queueService.enqueue).not.toHaveBeenCalled();
        expect(eventAuditService.recordReceived).not.toHaveBeenCalled();
    });
});
