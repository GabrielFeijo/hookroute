import { EgressMode } from '../domain/enums';
import { validateEnvironment } from './environment';

describe('environment configuration', () => {
    it('applies safe local defaults and coerces numeric and boolean values', () => {
        expect(validateEnvironment({ PORT: '4000', EGRESS_TIMEOUT_MS: '5000' })).toEqual({
            NODE_ENV: 'development',
            PORT: 4000,
            WORKER_MANAGEMENT_PORT: 8081,
            DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/hookroute?schema=public',
            REDIS_URL: 'redis://localhost:6379',
            WEBHOOK_SIGNATURE_TOLERANCE_MS: 300_000,
            EGRESS_MODE: EgressMode.SIMULATED,
            WEBHOOK_DESTINATION_BASE_URL: 'https://example.com/webhooks',
            EGRESS_TIMEOUT_MS: 5000,
            EGRESS_SIMULATED_LATENCY_MS: 50,
            EGRESS_CIRCUIT_FAILURE_THRESHOLD: 3,
            EGRESS_CIRCUIT_OPEN_MS: 30_000,
            EGRESS_ALLOW_PAYLOAD_SIMULATION: true,
            OTEL_ENABLED: true,
            OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318',
            OTEL_METRICS_EXPORT_INTERVAL_MS: 10_000,
            HOOKROUTE_ENVIRONMENT: 'local',
        });
    });

    it('defaults PORT to 8080 and disables payload simulation in production and OTel in test', () => {
        const prod = validateEnvironment({
            NODE_ENV: 'production',
            WEBHOOK_SECRET: 'webhook-secret-with-at-least-32-characters',
            ADMIN_API_KEY: 'admin-api-key-with-at-least-32-characters',
        });
        expect(prod.PORT).toBe(8080);
        expect(prod.EGRESS_ALLOW_PAYLOAD_SIMULATION).toBe(false);
        expect(prod.OTEL_ENABLED).toBe(true);

        const testEnv = validateEnvironment({ NODE_ENV: 'test' });
        expect(testEnv.OTEL_ENABLED).toBe(false);
        expect(testEnv.EGRESS_ALLOW_PAYLOAD_SIMULATION).toBe(true);
    });

    it('parses explicit boolean strings and native booleans', () => {
        expect(
            validateEnvironment({
                EGRESS_ALLOW_PAYLOAD_SIMULATION: 'false',
                OTEL_ENABLED: 'true',
            }),
        ).toEqual(expect.objectContaining({ EGRESS_ALLOW_PAYLOAD_SIMULATION: false, OTEL_ENABLED: true }));

        expect(
            validateEnvironment({
                NODE_ENV: 'test',
                EGRESS_ALLOW_PAYLOAD_SIMULATION: true,
                OTEL_ENABLED: false,
            }),
        ).toEqual(expect.objectContaining({ EGRESS_ALLOW_PAYLOAD_SIMULATION: true, OTEL_ENABLED: false }));
    });

    it('requires strong webhook and administrative secrets in production', () => {
        expect(() => validateEnvironment({ NODE_ENV: 'production' })).toThrow(/WEBHOOK_SECRET.*ADMIN_API_KEY/);

        expect(() =>
            validateEnvironment({
                NODE_ENV: 'production',
                WEBHOOK_SECRET: 'webhook-secret-with-at-least-32-characters',
                ADMIN_API_KEY: 'admin-api-key-with-at-least-32-characters',
            }),
        ).not.toThrow();
    });

    it('normalizes empty optional secrets and booleans outside production', () => {
        expect(
            validateEnvironment({
                WEBHOOK_SECRET: '   ',
                ADMIN_API_KEY: '',
                OTEL_ENABLED: '',
                EGRESS_ALLOW_PAYLOAD_SIMULATION: null,
            }),
        ).toEqual(
            expect.objectContaining({
                WEBHOOK_SECRET: undefined,
                ADMIN_API_KEY: undefined,
                OTEL_ENABLED: true,
                EGRESS_ALLOW_PAYLOAD_SIMULATION: true,
            }),
        );
    });

    it('accepts documented numeric boundaries', () => {
        expect(
            validateEnvironment({
                NODE_ENV: 'test',
                PORT: 65_535,
                WORKER_MANAGEMENT_PORT: 65_535,
                WEBHOOK_SIGNATURE_TOLERANCE_MS: 86_400_000,
                EGRESS_TIMEOUT_MS: 120_000,
                EGRESS_SIMULATED_LATENCY_MS: 0,
                EGRESS_CIRCUIT_FAILURE_THRESHOLD: 100,
                EGRESS_CIRCUIT_OPEN_MS: 3_600_000,
                OTEL_METRICS_EXPORT_INTERVAL_MS: 300_000,
                customSetting: 'preserved',
            }),
        ).toEqual(
            expect.objectContaining({
                NODE_ENV: 'test',
                PORT: 65_535,
                WORKER_MANAGEMENT_PORT: 65_535,
                WEBHOOK_SIGNATURE_TOLERANCE_MS: 86_400_000,
                EGRESS_TIMEOUT_MS: 120_000,
                EGRESS_SIMULATED_LATENCY_MS: 0,
                EGRESS_CIRCUIT_FAILURE_THRESHOLD: 100,
                EGRESS_CIRCUIT_OPEN_MS: 3_600_000,
                OTEL_METRICS_EXPORT_INTERVAL_MS: 300_000,
                customSetting: 'preserved',
            }),
        );
    });

    it('accepts both documented egress modes explicitly', () => {
        expect(validateEnvironment({ EGRESS_MODE: 'simulated' }).EGRESS_MODE).toBe(EgressMode.SIMULATED);
        expect(validateEnvironment({ EGRESS_MODE: 'real' }).EGRESS_MODE).toBe(EgressMode.REAL);
    });

    it.each(['development', 'test', 'production'] as const)('accepts the documented %s environment', (NODE_ENV) => {
        const productionSecrets =
            NODE_ENV === 'production'
                ? {
                      WEBHOOK_SECRET: 'webhook-secret-with-at-least-32-characters',
                      ADMIN_API_KEY: 'admin-api-key-with-at-least-32-characters',
                  }
                : {};

        expect(validateEnvironment({ NODE_ENV, ...productionSecrets }).NODE_ENV).toBe(NODE_ENV);
    });

    it('reports the complete production-secret validation contract', () => {
        expect(() => validateEnvironment({ NODE_ENV: 'production' })).toThrow(
            'Invalid environment configuration: WEBHOOK_SECRET: WEBHOOK_SECRET is required in production and must contain at least 32 characters.; ADMIN_API_KEY: ADMIN_API_KEY is required in production and must contain at least 32 characters.',
        );
    });

    it.each([
        {
            WEBHOOK_SECRET: 'webhook-secret-with-at-least-32-characters',
            expected: /ADMIN_API_KEY/,
        },
        {
            ADMIN_API_KEY: 'admin-api-key-with-at-least-32-characters',
            expected: /WEBHOOK_SECRET/,
        },
    ])('reports each missing production secret independently', ({ expected, ...configuration }) => {
        expect(() => validateEnvironment({ NODE_ENV: 'production', ...configuration })).toThrow(expected);
    });

    it.each([
        { PORT: 'invalid' },
        { WORKER_MANAGEMENT_PORT: 0 },
        { REDIS_URL: 'not-a-url' },
        { OTEL_EXPORTER_OTLP_ENDPOINT: 'not-a-url' },
        { EGRESS_MODE: 'unsafe' },
        { EGRESS_ALLOW_PAYLOAD_SIMULATION: 'maybe' },
        { OTEL_ENABLED: 'invalid' },
        { HOOKROUTE_ENVIRONMENT: '   ' },
        { OTEL_METRICS_EXPORT_INTERVAL_MS: 999 },
        { WEBHOOK_SIGNATURE_TOLERANCE_MS: '0' },
        { EGRESS_CIRCUIT_FAILURE_THRESHOLD: '-1' },
        { PORT: 0 },
        { PORT: 65_536 },
        { WEBHOOK_SECRET: 'x'.repeat(31) },
        { WEBHOOK_SIGNATURE_TOLERANCE_MS: 86_400_001 },
        { EGRESS_TIMEOUT_MS: 120_001 },
        { EGRESS_SIMULATED_LATENCY_MS: -1 },
        { EGRESS_CIRCUIT_FAILURE_THRESHOLD: 101 },
        { EGRESS_CIRCUIT_OPEN_MS: 0 },
        { EGRESS_CIRCUIT_OPEN_MS: 3_600_001 },
    ])('rejects malformed configuration %#', (configuration) => {
        expect(() => validateEnvironment(configuration)).toThrow('Invalid environment configuration');
    });
});
