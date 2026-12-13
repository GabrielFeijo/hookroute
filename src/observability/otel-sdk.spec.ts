import type { IncomingMessage } from 'node:http';
import { AppConfigService } from '../config/app-config.service';

const mockStart = jest.fn();
const mockShutdown = jest.fn().mockResolvedValue(undefined);
const MockNodeSDK = jest.fn().mockImplementation((options: unknown) => ({
    options,
    start: mockStart,
    shutdown: mockShutdown,
}));

const MockOTLPTraceExporter = jest.fn().mockImplementation((options: unknown) => ({ kind: 'trace', options }));
const MockOTLPMetricExporter = jest.fn().mockImplementation((options: unknown) => ({ kind: 'metric', options }));
const MockOTLPLogExporter = jest.fn().mockImplementation((options: unknown) => ({ kind: 'log', options }));
const MockPeriodicExportingMetricReader = jest
    .fn()
    .mockImplementation((options: unknown) => ({ kind: 'reader', options }));
const MockBatchLogRecordProcessor = jest
    .fn()
    .mockImplementation((options: unknown) => ({ kind: 'logProcessor', options }));
const MockHttpInstrumentation = jest.fn().mockImplementation((options: unknown) => ({ kind: 'http', options }));
const MockExpressInstrumentation = jest.fn().mockImplementation(() => ({ kind: 'express' }));
const MockPgInstrumentation = jest.fn().mockImplementation((options: unknown) => ({ kind: 'pg', options }));
const MockIORedisInstrumentation = jest.fn().mockImplementation((options: unknown) => ({ kind: 'ioredis', options }));
const mockMerge = jest.fn().mockImplementation((other: unknown) => ({ mergedWith: other }));
const mockDefaultResource = jest.fn().mockReturnValue({ merge: mockMerge });
const mockResourceFromAttributes = jest.fn().mockImplementation((attrs: unknown) => ({ attrs }));

jest.mock('@opentelemetry/sdk-node', () => ({ NodeSDK: MockNodeSDK }));
jest.mock('@opentelemetry/exporter-trace-otlp-http', () => ({ OTLPTraceExporter: MockOTLPTraceExporter }));
jest.mock('@opentelemetry/exporter-metrics-otlp-http', () => ({ OTLPMetricExporter: MockOTLPMetricExporter }));
jest.mock('@opentelemetry/exporter-logs-otlp-http', () => ({ OTLPLogExporter: MockOTLPLogExporter }));
jest.mock('@opentelemetry/sdk-metrics', () => ({
    PeriodicExportingMetricReader: MockPeriodicExportingMetricReader,
}));
jest.mock('@opentelemetry/sdk-logs', () => ({ BatchLogRecordProcessor: MockBatchLogRecordProcessor }));
jest.mock('@opentelemetry/instrumentation-http', () => ({ HttpInstrumentation: MockHttpInstrumentation }));
jest.mock('@opentelemetry/instrumentation-express', () => ({ ExpressInstrumentation: MockExpressInstrumentation }));
jest.mock('@opentelemetry/instrumentation-pg', () => ({ PgInstrumentation: MockPgInstrumentation }));
jest.mock('@opentelemetry/instrumentation-ioredis', () => ({ IORedisInstrumentation: MockIORedisInstrumentation }));
jest.mock('@opentelemetry/resources', () => ({
    defaultResource: mockDefaultResource,
    resourceFromAttributes: mockResourceFromAttributes,
}));

import { shouldIgnoreIncomingRequest, shutdownOtel, startOtel } from './otel-sdk';

describe('otel-sdk', () => {
    afterEach(async () => {
        await shutdownOtel();
        jest.clearAllMocks();
    });

    describe('shouldIgnoreIncomingRequest', () => {
        it('ignores health endpoints with or without query strings and allows other routes', () => {
            expect(shouldIgnoreIncomingRequest(undefined)).toBe(false);
            expect(shouldIgnoreIncomingRequest('')).toBe(false);
            expect(shouldIgnoreIncomingRequest('/health')).toBe(true);
            expect(shouldIgnoreIncomingRequest('/health?probe=1')).toBe(true);
            expect(shouldIgnoreIncomingRequest('/api/health')).toBe(true);
            expect(shouldIgnoreIncomingRequest('/api/health?probe=1')).toBe(true);
            expect(shouldIgnoreIncomingRequest('/api/healthcheck')).toBe(false);
            expect(shouldIgnoreIncomingRequest('/api/ingestion/webhooks')).toBe(false);
        });
    });

    it('returns null without creating NodeSDK when OTEL_ENABLED is false', async () => {
        const config = new AppConfigService({ OTEL_ENABLED: 'false' });

        expect(startOtel('hookroute-api', config)).toBeNull();
        expect(MockNodeSDK).not.toHaveBeenCalled();

        await shutdownOtel();
        expect(mockShutdown).not.toHaveBeenCalled();
    });

    it('uses default AppConfigService when config is omitted', () => {
        const original = process.env.OTEL_ENABLED;
        process.env.OTEL_ENABLED = 'false';

        try {
            expect(startOtel('hookroute-api')).toBeNull();
        } finally {
            if (original === undefined) {
                delete process.env.OTEL_ENABLED;
            } else {
                process.env.OTEL_ENABLED = original;
            }
        }
    });

    it('initializes NodeSDK with OTLP trace, metric, and log exporters and shuts down idempotently', async () => {
        const config = new AppConfigService({
            OTEL_ENABLED: 'true',
            OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318///',
            OTEL_METRICS_EXPORT_INTERVAL_MS: '5000',
            HOOKROUTE_ENVIRONMENT: 'docker',
        });

        const sdk = startOtel('hookroute-worker', config);
        expect(sdk).not.toBeNull();
        expect(startOtel('hookroute-worker', config)).toBe(sdk);
        expect(MockNodeSDK).toHaveBeenCalledTimes(1);
        expect(mockStart).toHaveBeenCalledTimes(1);

        expect(mockResourceFromAttributes).toHaveBeenCalledWith({
            'service.name': 'hookroute-worker',
            'service.namespace': 'hookroute',
            'service.version': '0.1.0',
            'deployment.environment.name': 'docker',
        });
        expect(MockOTLPTraceExporter).toHaveBeenCalledWith({ url: 'http://otel-collector:4318/v1/traces' });
        expect(MockOTLPMetricExporter).toHaveBeenCalledWith({ url: 'http://otel-collector:4318/v1/metrics' });
        expect(MockPeriodicExportingMetricReader).toHaveBeenCalledWith({
            exporter: { kind: 'metric', options: { url: 'http://otel-collector:4318/v1/metrics' } },
            exportIntervalMillis: 5000,
        });
        expect(MockOTLPLogExporter).toHaveBeenCalledWith({ url: 'http://otel-collector:4318/v1/logs' });
        expect(MockBatchLogRecordProcessor).toHaveBeenCalledWith({
            exporter: {
                kind: 'log',
                options: { url: 'http://otel-collector:4318/v1/logs' },
            },
        });
        expect(MockPgInstrumentation).toHaveBeenCalledWith({ requireParentSpan: true });
        expect(MockIORedisInstrumentation).toHaveBeenCalledWith({ requireParentSpan: true });
        expect(MockExpressInstrumentation).toHaveBeenCalledTimes(1);

        const httpConfig = MockHttpInstrumentation.mock.calls[0][0] as {
            ignoreIncomingRequestHook: (request: IncomingMessage) => boolean;
        };
        expect(httpConfig.ignoreIncomingRequestHook({ url: '/api/health' } as IncomingMessage)).toBe(true);
        expect(httpConfig.ignoreIncomingRequestHook({ url: '/api/events' } as IncomingMessage)).toBe(false);

        const sdkOptions = MockNodeSDK.mock.calls[0][0] as {
            resource: unknown;
            traceExporter: unknown;
            metricReaders: unknown[];
            logRecordProcessors: unknown[];
            instrumentations: unknown[];
        };
        expect(sdkOptions.resource).toEqual({
            mergedWith: {
                attrs: {
                    'service.name': 'hookroute-worker',
                    'service.namespace': 'hookroute',
                    'service.version': '0.1.0',
                    'deployment.environment.name': 'docker',
                },
            },
        });
        expect(sdkOptions.metricReaders).toHaveLength(1);
        expect(sdkOptions.logRecordProcessors).toHaveLength(1);
        expect(sdkOptions.instrumentations).toHaveLength(4);

        await shutdownOtel();
        expect(mockShutdown).toHaveBeenCalledTimes(1);

        const restarted = startOtel('hookroute-worker', config);
        expect(restarted).not.toBeNull();
        expect(MockNodeSDK).toHaveBeenCalledTimes(2);
    });
});
