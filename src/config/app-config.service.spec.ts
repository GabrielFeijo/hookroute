import { EgressMode } from '../domain/enums';
import { AppConfigService } from './app-config.service';

describe('AppConfigService', () => {
    it('exposes typed getters validated from the given configuration map', () => {
        const config = new AppConfigService({
            NODE_ENV: 'development',
            PORT: '9090',
            WORKER_MANAGEMENT_PORT: '9091',
            DATABASE_URL: 'postgresql://user:pass@db:5432/hookroute',
            REDIS_URL: 'redis://redis:6379',
            WEBHOOK_SECRET: 'webhook-secret-with-at-least-32-characters',
            WEBHOOK_SIGNATURE_TOLERANCE_MS: '60000',
            ADMIN_API_KEY: 'admin-api-key-with-at-least-32-characters',
            EGRESS_MODE: 'real',
            WEBHOOK_DESTINATION_BASE_URL: 'https://receiver.example/hooks',
            EGRESS_TIMEOUT_MS: '4500',
            EGRESS_SIMULATED_LATENCY_MS: '80',
            EGRESS_CIRCUIT_FAILURE_THRESHOLD: '4',
            EGRESS_CIRCUIT_OPEN_MS: '15000',
            EGRESS_ALLOW_PAYLOAD_SIMULATION: 'false',
            OTEL_ENABLED: 'true',
            OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318',
            OTEL_METRICS_EXPORT_INTERVAL_MS: '5000',
            HOOKROUTE_ENVIRONMENT: 'staging',
        });

        expect(config.port).toBe(9090);
        expect(config.workerManagementPort).toBe(9091);
        expect(config.databaseUrl).toBe('postgresql://user:pass@db:5432/hookroute');
        expect(config.redisUrl).toBe('redis://redis:6379');
        expect(config.webhookSecret).toBe('webhook-secret-with-at-least-32-characters');
        expect(config.webhookSignatureToleranceMs).toBe(60_000);
        expect(config.adminApiKey).toBe('admin-api-key-with-at-least-32-characters');
        expect(config.egressMode).toBe(EgressMode.REAL);
        expect(config.destinationBaseUrl).toBe('https://receiver.example/hooks');
        expect(config.egressTimeoutMs).toBe(4500);
        expect(config.egressSimulatedLatencyMs).toBe(80);
        expect(config.egressCircuitFailureThreshold).toBe(4);
        expect(config.egressCircuitOpenMs).toBe(15_000);
        expect(config.allowPayloadSimulation).toBe(false);
        expect(config.otelEnabled).toBe(true);
        expect(config.otlpEndpoint).toBe('http://otel-collector:4318');
        expect(config.otelMetricsExportIntervalMs).toBe(5000);
        expect(config.deploymentEnvironment).toBe('staging');
    });

    it('defaults to process.env when no source is supplied', () => {
        const config = new AppConfigService();
        expect(config.port).toBeGreaterThan(0);
    });
});
