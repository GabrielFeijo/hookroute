import { propagation, ROOT_CONTEXT } from '@opentelemetry/api';
import { UnrecoverableError } from 'bullmq';
import {
    buildDestinationUrl,
    extractEnvelopeMetadata,
    extractParentTraceContext,
    MalformedWebhookJobError,
    normalizeWebhookJobEnvelope,
} from './webhook-job-envelope';

describe('webhook-job-envelope', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('normalizes valid envelopes with optional traceparent, correlationId, and idempotencyKey', () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:05.000Z'));

        expect(
            normalizeWebhookJobEnvelope({
                eventType: 'order.created',
                data: { id: '123' },
                receivedAt: '2026-07-18T00:00:00.000Z',
                source: 'ingestion-api',
                auditEventId: 'evt-1',
                idempotencyKey: 'idem-1',
                correlationId: 'corr-1',
                traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
            }),
        ).toEqual({
            eventType: 'order.created',
            data: { id: '123' },
            receivedAt: '2026-07-18T00:00:00.000Z',
            source: 'ingestion-api',
            auditEventId: 'evt-1',
            idempotencyKey: 'idem-1',
            correlationId: 'corr-1',
            traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        });

        expect(
            normalizeWebhookJobEnvelope({
                eventType: 'order.minimal',
                data: { ok: true },
                receivedAt: 123,
                source: 456,
                auditEventId: 789,
            }),
        ).toEqual({
            eventType: 'order.minimal',
            data: { ok: true },
            receivedAt: '2026-07-18T00:00:05.000Z',
            source: 'worker',
            auditEventId: undefined,
        });
    });

    it('throws MalformedWebhookJobError (UnrecoverableError) for invalid envelopes', () => {
        for (const bad of [undefined, null, 'raw', 42, []]) {
            expect(() => normalizeWebhookJobEnvelope(bad)).toThrow(MalformedWebhookJobError);
            expect(() => normalizeWebhookJobEnvelope(bad)).toThrow('Payload must be a JSON object.');
        }

        for (const badType of [undefined, '', '   ', 99]) {
            try {
                normalizeWebhookJobEnvelope({ eventType: badType, data: {} });
                throw new Error('Expected MalformedWebhookJobError');
            } catch (error) {
                expect(error).toBeInstanceOf(MalformedWebhookJobError);
                expect(error).toBeInstanceOf(UnrecoverableError);
                expect((error as Error).message).toBe('Payload must contain a non-empty eventType.');
            }
        }

        for (const badData of [undefined, null, 'raw', 99, []]) {
            expect(() => normalizeWebhookJobEnvelope({ eventType: 'order.created', data: badData })).toThrow(
                'Payload must contain a data object.',
            );
        }
    });

    it('extracts metadata safely from arbitrary job payloads', () => {
        expect(extractEnvelopeMetadata(null)).toEqual({});
        expect(extractEnvelopeMetadata('bad')).toEqual({});
        expect(extractEnvelopeMetadata([])).toEqual({});
        expect(extractEnvelopeMetadata({ auditEventId: 123, receivedAt: 'not-a-date' })).toEqual({
            auditEventId: undefined,
            correlationId: undefined,
            traceparent: undefined,
            receivedAtMs: undefined,
        });
        expect(
            extractEnvelopeMetadata({
                auditEventId: 'evt-1',
                correlationId: 'corr-1',
                traceparent: '00-abc',
                receivedAt: '2026-07-18T00:00:00.000Z',
            }),
        ).toEqual({
            auditEventId: 'evt-1',
            correlationId: 'corr-1',
            traceparent: '00-abc',
            receivedAtMs: Date.parse('2026-07-18T00:00:00.000Z'),
        });
    });

    it('extracts parent OpenTelemetry context and builds encoded destination URLs', () => {
        const extractSpy = jest.spyOn(propagation, 'extract');
        expect(extractParentTraceContext()).toBe(ROOT_CONTEXT);
        expect(extractSpy).not.toHaveBeenCalled();

        extractParentTraceContext('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
        expect(extractSpy).toHaveBeenCalledWith(ROOT_CONTEXT, {
            traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        });

        expect(buildDestinationUrl('https://webhook.site/abc///', 'payment/captured')).toBe(
            'https://webhook.site/abc/payment%2Fcaptured',
        );
    });
});
