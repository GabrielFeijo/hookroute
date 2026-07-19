import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type CorrelatedRequest = Request & { correlationId?: string };

export function correlationIdMiddleware(request: CorrelatedRequest, response: Response, next: NextFunction) {
    const incomingCorrelationId = request.headers['x-correlation-id'];
    const correlationId = Array.isArray(incomingCorrelationId) ? incomingCorrelationId[0] : incomingCorrelationId;

    request.correlationId = correlationId || randomUUID();
    response.setHeader('x-correlation-id', request.correlationId);

    next();
}
