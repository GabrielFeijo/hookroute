import { type ArgumentsHost, BadRequestException, HttpException, InternalServerErrorException } from '@nestjs/common';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { StructuredLogger } from '../logger/structured.logger';
import { ApiExceptionFilter } from './api-exception.filter';

describe('ApiExceptionFilter', () => {
    function createHost(requestOverrides: Record<string, unknown> = {}) {
        const json = jest.fn();
        const status = jest.fn().mockReturnValue({ json });
        const request = {
            method: 'POST',
            originalUrl: '/api/ingestion/webhooks',
            correlationId: 'corr-123',
            ...requestOverrides,
        };

        const host = {
            switchToHttp: () => ({
                getRequest: () => request,
                getResponse: () => ({ status }),
            }),
        } as unknown as ArgumentsHost;

        return { host, status, json };
    }

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('logs structured WARN and returns standard body for 4xx HttpExceptions', () => {
        const logger = { warn: jest.fn(), error: jest.fn() };
        const filter = new ApiExceptionFilter(logger as unknown as StructuredLogger);

        const arrayValidation = new BadRequestException(['eventType must be a string', 'data should not be empty']);
        const first = createHost();
        filter.catch(arrayValidation, first.host);
        expect(first.status).toHaveBeenCalledWith(400);
        expect(first.json).toHaveBeenCalledWith({
            message: ['eventType must be a string', 'data should not be empty'],
            error: 'Bad Request',
            statusCode: 400,
        });
        expect(logger.warn).toHaveBeenCalledWith('HTTP request rejected', {
            code_function: 'ApiExceptionFilter.catch',
            method: 'POST',
            path: '/api/ingestion/webhooks',
            statusCode: 400,
            reason: 'eventType must be a string; data should not be empty',
        });

        const stringException = new HttpException('Rate limited', 429);
        const second = createHost({ originalUrl: undefined, url: '/api/events' });
        filter.catch(stringException, second.host);
        expect(second.status).toHaveBeenCalledWith(429);
        expect(second.json).toHaveBeenCalledWith({ statusCode: 429, message: 'Rate limited' });
        expect(logger.warn).toHaveBeenLastCalledWith('HTTP request rejected', {
            code_function: 'ApiExceptionFilter.catch',
            method: 'POST',
            path: '/api/events',
            statusCode: 429,
            reason: 'Rate limited',
        });

        const objectWithoutMessage = new HttpException({ code: 'CUSTOM_400' }, 400);
        const third = createHost();
        filter.catch(objectWithoutMessage, third.host);
        expect(logger.warn).toHaveBeenLastCalledWith(
            'HTTP request rejected',
            expect.objectContaining({ reason: 'Request rejected' }),
        );
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('logs structured ERROR, marks active OTel span as ERROR, and masks unhandled 5xx details', () => {
        const recordException = jest.fn();
        const setStatus = jest.fn();
        jest.spyOn(trace, 'getSpan').mockReturnValue({
            recordException,
            setStatus,
        } as unknown as ReturnType<typeof trace.getSpan>);

        const logger = { warn: jest.fn(), error: jest.fn() };
        const filter = new ApiExceptionFilter(logger as unknown as StructuredLogger);

        const boom = new Error('sensitive SQL error');
        const first = createHost();
        filter.catch(boom, first.host);

        expect(first.status).toHaveBeenCalledWith(500);
        expect(first.json).toHaveBeenCalledWith({
            statusCode: 500,
            message: 'Internal server error',
            correlationId: 'corr-123',
        });
        expect(recordException).toHaveBeenCalledWith(boom);
        expect(setStatus).toHaveBeenCalledWith({
            code: SpanStatusCode.ERROR,
            message: 'sensitive SQL error',
        });
        expect(logger.error).toHaveBeenCalledWith(
            'HTTP request failed with server error',
            expect.objectContaining({
                code_function: 'ApiExceptionFilter.catch',
                method: 'POST',
                path: '/api/ingestion/webhooks',
                statusCode: 500,
                error: 'sensitive SQL error',
                stack: expect.any(String),
            }),
        );

        const stacklessHttp500 = new InternalServerErrorException('Upstream down');
        stacklessHttp500.stack = '';
        const second = createHost({ correlationId: undefined });
        filter.catch(stacklessHttp500, second.host);
        expect(second.status).toHaveBeenCalledWith(500);
        expect(second.json).toHaveBeenCalledWith({
            message: 'Upstream down',
            error: 'Internal Server Error',
            statusCode: 500,
        });
        const secondLogPayload = logger.error.mock.calls[1][1] as Record<string, unknown>;
        expect('stack' in secondLogPayload).toBe(false);

        const nonError = 'string crash';
        const third = createHost({ correlationId: undefined, originalUrl: undefined, url: '/api/health' });
        filter.catch(nonError, third.host);
        expect(third.json).toHaveBeenCalledWith({
            statusCode: 500,
            message: 'Internal server error',
        });
        expect(setStatus).toHaveBeenLastCalledWith({
            code: SpanStatusCode.ERROR,
            message: 'Unhandled server exception',
        });
        expect(logger.error).toHaveBeenLastCalledWith('HTTP request failed with server error', {
            code_function: 'ApiExceptionFilter.catch',
            method: 'POST',
            path: '/api/health',
            statusCode: 500,
            error: 'Unknown error',
        });

        jest.spyOn(trace, 'getSpan').mockReturnValue(undefined);
        const fourth = createHost();
        filter.catch(new Error('no span'), fourth.host);
        expect(fourth.status).toHaveBeenCalledWith(500);
    });
});
