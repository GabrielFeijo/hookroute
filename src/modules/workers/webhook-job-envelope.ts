import { type Context, propagation, ROOT_CONTEXT } from '@opentelemetry/api';
import { UnrecoverableError } from 'bullmq';

export class MalformedWebhookJobError extends UnrecoverableError {}

export type NormalizedWebhookJobEnvelope = {
    eventType: string;
    data: Record<string, unknown>;
    receivedAt: string;
    source: string;
    auditEventId?: string;
    idempotencyKey?: string;
    correlationId?: string;
    traceparent?: string;
};

export type WebhookEnvelopeMetadata = {
    auditEventId?: string;
    correlationId?: string;
    traceparent?: string;
    receivedAtMs?: number;
};

export function normalizeWebhookJobEnvelope(payload: unknown): NormalizedWebhookJobEnvelope {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new MalformedWebhookJobError('Payload must be a JSON object.');
    }

    const record = payload as Record<string, unknown>;
    const eventType = record.eventType;
    const data = record.data;

    if (typeof eventType !== 'string' || !eventType.trim()) {
        throw new MalformedWebhookJobError('Payload must contain a non-empty eventType.');
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new MalformedWebhookJobError('Payload must contain a data object.');
    }

    return {
        eventType,
        data: data as Record<string, unknown>,
        receivedAt: typeof record.receivedAt === 'string' ? record.receivedAt : new Date().toISOString(),
        source: typeof record.source === 'string' ? record.source : 'worker',
        auditEventId: typeof record.auditEventId === 'string' ? record.auditEventId : undefined,
        ...(typeof record.idempotencyKey === 'string' ? { idempotencyKey: record.idempotencyKey } : {}),
        ...(typeof record.correlationId === 'string' ? { correlationId: record.correlationId } : {}),
        ...(typeof record.traceparent === 'string' ? { traceparent: record.traceparent } : {}),
    };
}

export function extractEnvelopeMetadata(payload: unknown): WebhookEnvelopeMetadata {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return {};
    }

    const record = payload as Record<string, unknown>;
    const parsedReceivedAt = typeof record.receivedAt === 'string' ? Date.parse(record.receivedAt) : Number.NaN;

    return {
        auditEventId: typeof record.auditEventId === 'string' ? record.auditEventId : undefined,
        correlationId: typeof record.correlationId === 'string' ? record.correlationId : undefined,
        traceparent: typeof record.traceparent === 'string' ? record.traceparent : undefined,
        receivedAtMs: Number.isFinite(parsedReceivedAt) ? parsedReceivedAt : undefined,
    };
}

export function extractParentTraceContext(traceparent?: string): Context {
    if (!traceparent) {
        return ROOT_CONTEXT;
    }

    return propagation.extract(ROOT_CONTEXT, { traceparent });
}

export function buildDestinationUrl(destinationBaseUrl: string, eventType: string): string {
    const normalizedBase = destinationBaseUrl.replace(/\/+$/, '');
    return `${normalizedBase}/${encodeURIComponent(eventType)}`;
}
