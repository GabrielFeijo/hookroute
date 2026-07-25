import { type CorrelatedRequest, correlationIdMiddleware } from './correlation-id.middleware';

describe('correlationIdMiddleware', () => {
    it('uses incoming correlation ID when present', () => {
        const request = { headers: { 'x-correlation-id': 'req-123' } } as unknown as CorrelatedRequest;
        const response = { setHeader: jest.fn() } as any;
        const next = jest.fn();

        correlationIdMiddleware(request, response, next);

        expect(request.correlationId).toBe('req-123');
        expect(response.setHeader).toHaveBeenCalledWith('x-correlation-id', 'req-123');
        expect(next).toHaveBeenCalled();
    });

    it('generates a correlation ID when missing', () => {
        const request = { headers: {} } as unknown as CorrelatedRequest;
        const response = { setHeader: jest.fn() } as any;
        const next = jest.fn();

        correlationIdMiddleware(request, response, next);

        expect(request.correlationId).toEqual(expect.any(String));
        expect(response.setHeader).toHaveBeenCalledWith('x-correlation-id', request.correlationId);
        expect(next).toHaveBeenCalled();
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
