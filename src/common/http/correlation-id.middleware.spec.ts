import { getLogContext } from '../context/request-context';
import { type CorrelatedRequest, correlationIdMiddleware } from './correlation-id.middleware';

describe('correlationIdMiddleware', () => {
    it('uses incoming correlation ID and binds it to async log context', () => {
        const request = { headers: { 'x-correlation-id': 'req-123' } } as unknown as CorrelatedRequest;
        const response = { setHeader: jest.fn() } as any;
        let observedContext: unknown;
        const next = jest.fn(() => {
            observedContext = getLogContext();
        });

        correlationIdMiddleware(request, response, next);

        expect(request.correlationId).toBe('req-123');
        expect(response.setHeader).toHaveBeenCalledWith('x-correlation-id', 'req-123');
        expect(observedContext).toEqual({ correlationId: 'req-123' });
        expect(next).toHaveBeenCalled();
    });

    it('generates a correlation ID when missing or blank', () => {
        for (const header of [undefined, '   ']) {
            const request = { headers: { 'x-correlation-id': header } } as unknown as CorrelatedRequest;
            const response = { setHeader: jest.fn() } as any;
            const next = jest.fn();

            correlationIdMiddleware(request, response, next);

            expect(request.correlationId).toMatch(/^[0-9a-f-]{36}$/);
            expect(response.setHeader).toHaveBeenCalledWith('x-correlation-id', request.correlationId);
            expect(next).toHaveBeenCalled();
        }
    });

    it('uses the first incoming correlation ID when header is repeated', () => {
        const request = { headers: { 'x-correlation-id': ['req-123', 'req-456'] } } as unknown as CorrelatedRequest;
        const response = { setHeader: jest.fn() } as any;
        const next = jest.fn();

        correlationIdMiddleware(request, response, next);

        expect(request.correlationId).toBe('req-123');
        expect(response.setHeader).toHaveBeenCalledWith('x-correlation-id', 'req-123');
        expect(next).toHaveBeenCalled();
    });
});
