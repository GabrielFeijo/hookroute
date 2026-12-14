import { Injectable, type LoggerService, Optional } from '@nestjs/common';
import { isSpanContextValid, context as otelContext, trace } from '@opentelemetry/api';
import { type LogAttributes, logs, SeverityNumber } from '@opentelemetry/api-logs';
import { HookRouteMetricsService, type LogSeverityLevel } from '../../modules/telemetry/hookroute-metrics.service';
import { getLogContext } from '../context/request-context';

const SEVERITY_NUMBERS: Record<LogSeverityLevel, SeverityNumber> = {
    DEBUG: SeverityNumber.DEBUG,
    INFO: SeverityNumber.INFO,
    WARN: SeverityNumber.WARN,
    ERROR: SeverityNumber.ERROR,
};

@Injectable()
export class StructuredLogger implements LoggerService {
    constructor(@Optional() private readonly metrics?: HookRouteMetricsService) {}

    log(message: unknown, contextOrAttributes?: string | Record<string, unknown>) {
        this.write('INFO', message, this.normalizeContextArg(contextOrAttributes));
    }

    info(message: unknown, contextOrAttributes?: string | Record<string, unknown>) {
        this.write('INFO', message, this.normalizeContextArg(contextOrAttributes));
    }

    warn(message: unknown, contextOrAttributes?: string | Record<string, unknown>) {
        this.write('WARN', message, this.normalizeContextArg(contextOrAttributes));
    }

    debug(message: unknown, contextOrAttributes?: string | Record<string, unknown>) {
        this.write('DEBUG', message, this.normalizeContextArg(contextOrAttributes));
    }

    verbose(message: unknown, contextOrAttributes?: string | Record<string, unknown>) {
        this.write('DEBUG', message, this.normalizeContextArg(contextOrAttributes));
    }

    error(message: unknown, traceOrAttributes?: string | Record<string, unknown>, context?: string) {
        const attributes: Record<string, unknown> = {};
        if (typeof traceOrAttributes === 'string') {
            if (traceOrAttributes.length > 0) {
                attributes.stack = traceOrAttributes;
            }
        } else if (traceOrAttributes) {
            Object.assign(attributes, traceOrAttributes);
        }

        if (context) {
            attributes.logger = context;
            if (!attributes.code_function) {
                attributes.code_function = context;
            }
        }

        this.write('ERROR', message, attributes);
    }

    private normalizeContextArg(contextOrAttributes?: string | Record<string, unknown>): Record<string, unknown> {
        if (!contextOrAttributes) {
            return {};
        }

        if (typeof contextOrAttributes === 'string') {
            return {
                logger: contextOrAttributes,
                code_function: contextOrAttributes,
            };
        }

        return { ...contextOrAttributes };
    }

    private write(level: LogSeverityLevel, message: unknown, attributes: Record<string, unknown>) {
        const timestamp = new Date().toISOString();
        const body = typeof message === 'string' ? message : JSON.stringify(message);
        const asyncContext = getLogContext();
        const activeContext = otelContext.active();
        const spanContext = trace.getSpan(activeContext)?.spanContext();
        const hasValidSpan = Boolean(spanContext && isSpanContextValid(spanContext));

        const merged: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(asyncContext)) {
            if (value !== undefined) {
                merged[key] = value;
            }
        }
        for (const [key, value] of Object.entries(attributes)) {
            if (value !== undefined) {
                merged[key] = value;
            }
        }

        const codeFunction =
            typeof merged.code_function === 'string' && merged.code_function.length > 0
                ? merged.code_function
                : typeof merged.logger === 'string' && merged.logger.length > 0
                  ? merged.logger
                  : 'StructuredLogger';

        const jsonRecord: Record<string, unknown> = {
            '@timestamp': timestamp,
            level,
            message: body,
            ...(hasValidSpan && spanContext ? { traceId: spanContext.traceId, spanId: spanContext.spanId } : {}),
            ...merged,
            code_function: codeFunction,
        };

        const serialized = `${JSON.stringify(jsonRecord)}\n`;
        if (level === 'ERROR') {
            process.stderr.write(serialized);
        } else {
            process.stdout.write(serialized);
        }

        const otelAttributes: LogAttributes = {
            correlationId: merged.correlationId === undefined ? '' : String(merged.correlationId),
            eventId: merged.eventId === undefined ? '' : String(merged.eventId),
            jobId: merged.jobId === undefined ? '' : String(merged.jobId),
            code_function: codeFunction,
        };

        for (const [key, value] of Object.entries(merged)) {
            if (key in otelAttributes) {
                continue;
            }

            if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
                otelAttributes[key] = value;
            } else {
                otelAttributes[key] = JSON.stringify(value);
            }
        }

        logs.getLogger('hookroute').emit({
            severityNumber: SEVERITY_NUMBERS[level],
            severityText: level,
            body,
            attributes: otelAttributes,
            context: activeContext,
        });

        this.metrics?.recordLogEvent(level);
    }
}
