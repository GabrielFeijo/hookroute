import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { runWithLogContext } from '../context/request-context';

export type CorrelatedRequest = Request & { correlationId?: string };

export function correlationIdMiddleware(request: CorrelatedRequest, response: Response, next: NextFunction) {
    const incomingCorrelationId = request.headers['x-correlation-id'];
    const raw = Array.isArray(incomingCorrelationId) ? incomingCorrelationId[0] : incomingCorrelationId;
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    const correlationId = trimmed || randomUUID();

    request.correlationId = correlationId;
    response.setHeader('x-correlation-id', correlationId);

    runWithLogContext({ correlationId }, () => {
        next();
    });
}
