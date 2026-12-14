import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { AppConfigService } from '../config/app-config.service';

let activeSdk: NodeSDK | null = null;

export function shouldIgnoreIncomingRequest(url?: string): boolean {
    if (!url) {
        return false;
    }

    const pathname = url.split('?')[0];
    return pathname === '/health' || pathname === '/api/health';
}

export function startOtel(serviceName: string, config = new AppConfigService()): NodeSDK | null {
    if (!config.otelEnabled) {
        return null;
    }

    if (activeSdk) {
        return activeSdk;
    }

    const baseUrl = config.otlpEndpoint.replace(/\/+$/, '');
    const resource = defaultResource().merge(
        resourceFromAttributes({
            'service.name': serviceName,
            'service.namespace': 'hookroute',
            'service.version': '0.1.0',
            'deployment.environment.name': config.deploymentEnvironment,
        }),
    );

    const sdk = new NodeSDK({
        resource,
        traceExporter: new OTLPTraceExporter({
            url: `${baseUrl}/v1/traces`,
        }),
        metricReaders: [
            new PeriodicExportingMetricReader({
                exporter: new OTLPMetricExporter({
                    url: `${baseUrl}/v1/metrics`,
                }),
                exportIntervalMillis: config.otelMetricsExportIntervalMs,
            }),
        ],
        logRecordProcessors: [
            new BatchLogRecordProcessor({
                exporter: new OTLPLogExporter({
                    url: `${baseUrl}/v1/logs`,
                }),
            }),
        ],
        instrumentations: [
            new HttpInstrumentation({
                ignoreIncomingRequestHook: (request) => shouldIgnoreIncomingRequest(request.url),
            }),
            new ExpressInstrumentation(),
            new PgInstrumentation({
                requireParentSpan: true,
            }),
            new IORedisInstrumentation({
                requireParentSpan: true,
            }),
        ],
    });

    sdk.start();
    activeSdk = sdk;

    return sdk;
}

export async function shutdownOtel(): Promise<void> {
    if (!activeSdk) {
        return;
    }

    const sdk = activeSdk;
    activeSdk = null;
    await sdk.shutdown();
}
