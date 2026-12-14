import { Injectable, Optional } from '@nestjs/common';
import { context as otelContext, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { getLogContext } from '../../common/context/request-context';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { AppConfigService } from '../../config/app-config.service';
import { CircuitState, EgressMode, EgressOutcome } from '../../domain/enums';
import { HookRouteMetricsService } from '../telemetry/hookroute-metrics.service';
import {
    type CircuitBreakerSnapshot,
    type CircuitOpenError,
    DestinationCircuitBreaker,
} from './destination-circuit-breaker';
import { EgressHttpClient, type OutboundDispatchHeaders } from './egress-http.client';

export type { CircuitBreakerSnapshot } from './destination-circuit-breaker';

export type CircuitBreakerState = CircuitState;

export type EgressDispatchResult = {
    dispatched: true;
    destination: string;
    statusCode: number;
    durationMs: number;
    attemptedAt: string;
    circuitState: CircuitState;
};

export type EgressSimulationOptions = {
    statusCode?: number;
    delayMs?: number;
};

@Injectable()
export class EgressService {
    private readonly config: AppConfigService;
    private readonly circuitBreaker: DestinationCircuitBreaker;
    private readonly httpClient: EgressHttpClient;

    constructor(
        @Optional() config?: AppConfigService,
        @Optional() private readonly metrics?: HookRouteMetricsService,
        @Optional() private readonly logger?: StructuredLogger,
    ) {
        this.config = config ?? new AppConfigService();
        this.httpClient = new EgressHttpClient(this.config.egressTimeoutMs);
        this.circuitBreaker = new DestinationCircuitBreaker(
            this.config.egressCircuitFailureThreshold,
            this.config.egressCircuitOpenMs,
            {
                onStateObserved: (destination, state) => {
                    this.metrics?.recordCircuitState(destination, state);
                },
                onTransition: (destination, from, to) => {
                    this.metrics?.recordCircuitTransition(destination, from, to);
                    this.logger?.warn(`Circuit breaker transitioned from ${from} to ${to}`, {
                        code_function: 'EgressService.onCircuitTransition',
                        destination,
                        from,
                        to,
                    });
                },
            },
        );
    }

    async dispatch(destination: string, payload: unknown): Promise<EgressDispatchResult> {
        const startedAt = Date.now();
        const attemptedAt = new Date().toISOString();
        const tracer = trace.getTracer('hookroute');

        return tracer.startActiveSpan(
            'egress dispatch',
            {
                kind: SpanKind.CLIENT,
                attributes: {
                    'peer.service': 'webhook-destination',
                    'url.full': destination,
                    'http.request.method': 'POST',
                    'hookroute.egress.mode': this.config.egressMode,
                },
            },
            async (span) => {
                let circuitState: CircuitState;
                try {
                    circuitState = this.circuitBreaker.assertPermitted(destination);
                } catch (error) {
                    const durationMs = Date.now() - startedAt;
                    this.metrics?.recordEgress(EgressOutcome.CIRCUIT_OPEN, undefined, durationMs);
                    const circuitError = error as CircuitOpenError;
                    span.recordException(circuitError);
                    span.setStatus({ code: SpanStatusCode.ERROR, message: circuitError.message });
                    this.logger?.warn('Egress dispatch short-circuited by open circuit breaker', {
                        code_function: 'EgressService.dispatch',
                        destination,
                        outcome: EgressOutcome.CIRCUIT_OPEN,
                    });
                    span.end();
                    throw error;
                }

                this.logger?.debug('Dispatching webhook payload to destination', {
                    code_function: 'EgressService.dispatch',
                    destination,
                    mode: this.config.egressMode,
                });

                let observedStatusCode: number | undefined;
                try {
                    observedStatusCode = await this.executeTransport(destination, payload);
                    span.setAttribute('http.response.status_code', observedStatusCode);
                    this.assertSuccessfulStatus(observedStatusCode);
                    this.circuitBreaker.recordSuccess(destination);

                    const durationMs = Date.now() - startedAt;
                    this.metrics?.recordEgress(EgressOutcome.SUCCESS, observedStatusCode, durationMs);

                    return {
                        dispatched: true as const,
                        destination,
                        statusCode: observedStatusCode,
                        durationMs,
                        attemptedAt,
                        circuitState,
                    };
                } catch (error) {
                    this.circuitBreaker.recordFailure(destination);
                    const durationMs = Date.now() - startedAt;
                    this.metrics?.recordEgress(EgressOutcome.FAILURE, observedStatusCode, durationMs);

                    if (error instanceof Error) {
                        span.recordException(error);
                        span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
                    } else {
                        span.setStatus({ code: SpanStatusCode.ERROR });
                    }
                    throw error;
                } finally {
                    span.end();
                }
            },
        );
    }

    getCircuitSnapshot(destination: string): CircuitBreakerSnapshot {
        return this.circuitBreaker.getSnapshot(destination);
    }

    private async executeTransport(destination: string, payload: unknown): Promise<number> {
        if (this.config.egressMode === EgressMode.REAL) {
            return this.httpClient.postJson(destination, payload, this.buildOutboundHeaders(payload));
        }

        const simulation = this.config.allowPayloadSimulation ? this.extractSimulationOptions(payload) : {};
        const statusCode = simulation.statusCode ?? 200;
        const delayMs = simulation.delayMs ?? this.config.egressSimulatedLatencyMs;
        await this.waitForSimulatedDispatch(delayMs, this.config.egressTimeoutMs);

        return statusCode;
    }

    private buildOutboundHeaders(payload: unknown): OutboundDispatchHeaders {
        const carrier: Record<string, string> = {};
        propagation.inject(otelContext.active(), carrier);

        const record =
            payload && typeof payload === 'object' && !Array.isArray(payload)
                ? (payload as Record<string, unknown>)
                : {};
        const idempotencyKey =
            typeof record.idempotencyKey === 'string' && record.idempotencyKey.length > 0
                ? record.idempotencyKey
                : typeof record.auditEventId === 'string' && record.auditEventId.length > 0
                  ? record.auditEventId
                  : undefined;
        const correlationId =
            getLogContext().correlationId ??
            (typeof record.correlationId === 'string' && record.correlationId.length > 0
                ? record.correlationId
                : undefined);

        return {
            idempotencyKey,
            correlationId,
            traceparent: carrier.traceparent,
        };
    }

    private assertSuccessfulStatus(statusCode: number) {
        if (statusCode >= 500) {
            throw new Error(`Egress destination failed with status ${statusCode}`);
        }

        if (statusCode >= 400) {
            throw new Error(`Egress destination rejected payload with status ${statusCode}`);
        }
    }

    private async waitForSimulatedDispatch(delayMs: number, timeoutMs: number) {
        if (delayMs > timeoutMs) {
            await this.sleep(timeoutMs);
            throw new Error(`Egress dispatch timed out after ${timeoutMs}ms`);
        }

        await this.sleep(delayMs);
    }

    private sleep(delayMs: number) {
        return new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    private extractSimulationOptions(payload: unknown): EgressSimulationOptions {
        const simulation = (
            payload as { data?: { simulate?: { statusCode?: unknown; delayMs?: unknown } | null } } | null
        )?.data?.simulate;

        return {
            statusCode: typeof simulation?.statusCode === 'number' ? simulation.statusCode : undefined,
            delayMs: typeof simulation?.delayMs === 'number' ? simulation.delayMs : undefined,
        };
    }
}
