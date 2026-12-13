import { Injectable } from '@nestjs/common';
import { EgressMode } from '../domain/enums';
import { type Environment, validateEnvironment } from './environment';

@Injectable()
export class AppConfigService {
    private readonly env: Environment;

    constructor(source: Record<string, unknown> = process.env) {
        this.env = validateEnvironment(source);
    }

    get port(): number {
        return this.env.PORT;
    }

    get workerManagementPort(): number {
        return this.env.WORKER_MANAGEMENT_PORT;
    }

    get databaseUrl(): string {
        return this.env.DATABASE_URL;
    }

    get redisUrl(): string {
        return this.env.REDIS_URL;
    }

    get webhookSecret(): string | undefined {
        return this.env.WEBHOOK_SECRET;
    }

    get webhookSignatureToleranceMs(): number {
        return this.env.WEBHOOK_SIGNATURE_TOLERANCE_MS;
    }

    get adminApiKey(): string | undefined {
        return this.env.ADMIN_API_KEY;
    }

    get egressMode(): EgressMode {
        return this.env.EGRESS_MODE;
    }

    get destinationBaseUrl(): string {
        return this.env.WEBHOOK_DESTINATION_BASE_URL;
    }

    get egressTimeoutMs(): number {
        return this.env.EGRESS_TIMEOUT_MS;
    }

    get egressSimulatedLatencyMs(): number {
        return this.env.EGRESS_SIMULATED_LATENCY_MS;
    }

    get egressCircuitFailureThreshold(): number {
        return this.env.EGRESS_CIRCUIT_FAILURE_THRESHOLD;
    }

    get egressCircuitOpenMs(): number {
        return this.env.EGRESS_CIRCUIT_OPEN_MS;
    }

    get allowPayloadSimulation(): boolean {
        return this.env.EGRESS_ALLOW_PAYLOAD_SIMULATION;
    }

    get otelEnabled(): boolean {
        return this.env.OTEL_ENABLED;
    }

    get otlpEndpoint(): string {
        return this.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    }

    get otelMetricsExportIntervalMs(): number {
        return this.env.OTEL_METRICS_EXPORT_INTERVAL_MS;
    }

    get deploymentEnvironment(): string {
        return this.env.HOOKROUTE_ENVIRONMENT;
    }
}
