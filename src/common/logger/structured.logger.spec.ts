import { trace } from '@opentelemetry/api';
import { logs, SeverityNumber } from '@opentelemetry/api-logs';
import type { HookRouteMetricsService } from '../../modules/telemetry/hookroute-metrics.service';
import { runWithLogContext } from '../context/request-context';
import { StructuredLogger } from './structured.logger';

describe('StructuredLogger', () => {
    const emit = jest.fn();
    let stdoutSpy: jest.SpyInstance;
    let stderrSpy: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
        stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
        jest.spyOn(logs, 'getLogger').mockReturnValue({ emit, enabled: () => true });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('writes enriched JSON to stdout/stderr, emits OTel LogRecords, and updates log counters', () => {
        const recordLogEvent = jest.fn();
        const logger = new StructuredLogger({ recordLogEvent } as unknown as HookRouteMetricsService);

        jest.spyOn(trace, 'getSpan').mockReturnValue({
            spanContext: () => ({
                traceId: '11111111111111111111111111111111',
                spanId: '2222222222222222',
                traceFlags: 1,
            }),
        } as unknown as ReturnType<typeof trace.getSpan>);

        runWithLogContext({ correlationId: 'corr-1', eventId: 'evt-1', jobId: 'job-1', attempt: 2 }, () => {
            logger.info('Webhook accepted', {
                code_function: 'IngestionService.ingest',
                outcome: 'accepted',
                nested: { ok: true },
                ignoredUndefined: undefined,
            });
        });

        expect(stdoutSpy).toHaveBeenCalledTimes(1);
        const rawLine = stdoutSpy.mock.calls[0][0] as string;
        expect(rawLine.endsWith('\n')).toBe(true);
        const parsed = JSON.parse(rawLine) as Record<string, unknown>;
        expect(parsed['@timestamp']).toEqual(expect.any(String));
        expect(parsed).toMatchObject({
            level: 'INFO',
            message: 'Webhook accepted',
            traceId: '11111111111111111111111111111111',
            spanId: '2222222222222222',
            correlationId: 'corr-1',
            eventId: 'evt-1',
            jobId: 'job-1',
            attempt: 2,
            code_function: 'IngestionService.ingest',
            outcome: 'accepted',
            nested: { ok: true },
        });
        expect('ignoredUndefined' in parsed).toBe(false);

        expect(logs.getLogger).toHaveBeenCalledWith('hookroute');
        expect(emit).toHaveBeenCalledWith(
            expect.objectContaining({
                severityNumber: SeverityNumber.INFO,
                severityText: 'INFO',
                body: 'Webhook accepted',
                attributes: {
                    correlationId: 'corr-1',
                    eventId: 'evt-1',
                    jobId: 'job-1',
                    code_function: 'IngestionService.ingest',
                    attempt: 2,
                    outcome: 'accepted',
                    nested: '{"ok":true}',
                },
            }),
        );
        expect(recordLogEvent).toHaveBeenCalledWith('INFO');
    });

    it('supports NestJS LoggerService methods, non-string messages, and missing spans or metrics', () => {
        jest.spyOn(trace, 'getSpan').mockReturnValue(undefined);
        const logger = new StructuredLogger();

        logger.log({ boot: true }, 'NestFactory');
        logger.warn('Slow destination');
        logger.debug('Debug check', 'QueueService');
        logger.verbose('Verbose check', { logger: 'WorkerBootstrap', flag: false });
        logger.error('Fatal crash', 'Error: boom\n    at worker.ts:10', 'WebhookWorker');
        logger.error('Empty stack error', '', 'WebhookWorker');
        logger.error('Structured error', { code_function: 'EgressService.dispatch', statusCode: 503 }, 'EgressService');

        expect(stdoutSpy).toHaveBeenCalledTimes(4);
        expect(stderrSpy).toHaveBeenCalledTimes(3);

        const firstLog = JSON.parse(stdoutSpy.mock.calls[0][0] as string) as Record<string, unknown>;
        expect(firstLog).toMatchObject({
            level: 'INFO',
            message: '{"boot":true}',
            logger: 'NestFactory',
            code_function: 'NestFactory',
        });
        expect('traceId' in firstLog).toBe(false);
        expect('spanId' in firstLog).toBe(false);

        const secondLog = JSON.parse(stdoutSpy.mock.calls[1][0] as string) as Record<string, unknown>;
        expect(secondLog).toMatchObject({
            level: 'WARN',
            message: 'Slow destination',
            code_function: 'StructuredLogger',
        });

        const thirdLog = JSON.parse(stdoutSpy.mock.calls[2][0] as string) as Record<string, unknown>;
        expect(thirdLog).toMatchObject({
            level: 'DEBUG',
            message: 'Debug check',
            logger: 'QueueService',
            code_function: 'QueueService',
        });

        const fourthLog = JSON.parse(stdoutSpy.mock.calls[3][0] as string) as Record<string, unknown>;
        expect(fourthLog).toMatchObject({
            level: 'DEBUG',
            message: 'Verbose check',
            logger: 'WorkerBootstrap',
            code_function: 'WorkerBootstrap',
            flag: false,
        });

        const firstErr = JSON.parse(stderrSpy.mock.calls[0][0] as string) as Record<string, unknown>;
        expect(firstErr).toMatchObject({
            level: 'ERROR',
            message: 'Fatal crash',
            stack: 'Error: boom\n    at worker.ts:10',
            logger: 'WebhookWorker',
            code_function: 'WebhookWorker',
        });

        const secondErr = JSON.parse(stderrSpy.mock.calls[1][0] as string) as Record<string, unknown>;
        expect('stack' in secondErr).toBe(false);
        expect(secondErr.code_function).toBe('WebhookWorker');

        const thirdErr = JSON.parse(stderrSpy.mock.calls[2][0] as string) as Record<string, unknown>;
        expect(thirdErr).toMatchObject({
            level: 'ERROR',
            message: 'Structured error',
            logger: 'EgressService',
            code_function: 'EgressService.dispatch',
            statusCode: 503,
        });

        expect(emit).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                severityNumber: SeverityNumber.WARN,
                severityText: 'WARN',
                attributes: {
                    correlationId: '',
                    eventId: '',
                    jobId: '',
                    code_function: 'StructuredLogger',
                },
            }),
        );
        expect(emit).toHaveBeenNthCalledWith(
            3,
            expect.objectContaining({
                severityNumber: SeverityNumber.DEBUG,
                severityText: 'DEBUG',
            }),
        );
        expect(emit).toHaveBeenNthCalledWith(
            5,
            expect.objectContaining({
                severityNumber: SeverityNumber.ERROR,
                severityText: 'ERROR',
            }),
        );
    });

    it('ignores invalid all-zero span contexts and skips undefined async context fields', () => {
        jest.spyOn(trace, 'getSpan').mockReturnValue({
            spanContext: () => ({
                traceId: '00000000000000000000000000000000',
                spanId: '0000000000000000',
                traceFlags: 0,
            }),
        } as unknown as ReturnType<typeof trace.getSpan>);

        const logger = new StructuredLogger();
        runWithLogContext({ correlationId: undefined }, () => {
            logger.error('No context error');
        });

        const errRecord = JSON.parse(stderrSpy.mock.calls[0][0] as string) as Record<string, unknown>;
        expect('traceId' in errRecord).toBe(false);
        expect('correlationId' in errRecord).toBe(false);
    });
});
