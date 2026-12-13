import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { context as otelContext, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Response } from 'express';
import { StructuredLogger } from '../logger/structured.logger';
import type { CorrelatedRequest } from './correlation-id.middleware';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
    constructor(private readonly logger: StructuredLogger) {}

    catch(exception: unknown, host: ArgumentsHost) {
        const http = host.switchToHttp();
        const request = http.getRequest<CorrelatedRequest>();
        const response = http.getResponse<Response>();

        const isHttp = exception instanceof HttpException;
        const statusCode = isHttp ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
        const body = isHttp
            ? this.normalizeHttpResponse(statusCode, exception.getResponse())
            : {
                  statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
                  message: 'Internal server error',
                  ...(request.correlationId ? { correlationId: request.correlationId } : {}),
              };

        if (statusCode >= 500) {
            const activeSpan = trace.getSpan(otelContext.active());
            if (exception instanceof Error) {
                activeSpan?.recordException(exception);
                activeSpan?.setStatus({ code: SpanStatusCode.ERROR, message: exception.message });
            } else {
                activeSpan?.setStatus({ code: SpanStatusCode.ERROR, message: 'Unhandled server exception' });
            }

            this.logger.error('HTTP request failed with server error', {
                code_function: 'ApiExceptionFilter.catch',
                method: request.method,
                path: request.originalUrl ?? request.url,
                statusCode,
                error: exception instanceof Error ? exception.message : 'Unknown error',
                ...(exception instanceof Error && exception.stack ? { stack: exception.stack } : {}),
            });
        } else {
            this.logger.warn('HTTP request rejected', {
                code_function: 'ApiExceptionFilter.catch',
                method: request.method,
                path: request.originalUrl ?? request.url,
                statusCode,
                reason: this.extractMessage(body),
            });
        }

        response.status(statusCode).json(body);
    }

    private normalizeHttpResponse(statusCode: number, raw: string | object): Record<string, unknown> {
        if (typeof raw === 'string') {
            return {
                statusCode,
                message: raw,
            };
        }

        return { ...(raw as Record<string, unknown>) };
    }

    private extractMessage(body: Record<string, unknown>): string {
        const msg = body.message;
        if (Array.isArray(msg)) {
            return msg.join('; ');
        }

        if (typeof msg === 'string') {
            return msg;
        }

        return 'Request rejected';
    }
}
