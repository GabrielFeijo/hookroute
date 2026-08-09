import { validateEnvironment } from './environment';

describe('environment configuration', () => {
    it('applies safe local defaults and coerces numeric values', () => {
        expect(validateEnvironment({ PORT: '4000', EGRESS_TIMEOUT_MS: '5000' })).toEqual({
            NODE_ENV: 'development',
            PORT: 4000,
            DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/hookroute?schema=public',
            REDIS_URL: 'redis://localhost:6379',
            WEBHOOK_SIGNATURE_TOLERANCE_MS: 300_000,
            EGRESS_MODE: 'simulated',
            WEBHOOK_DESTINATION_BASE_URL: 'https://example.com/webhooks',
            EGRESS_TIMEOUT_MS: 5000,
            EGRESS_SIMULATED_LATENCY_MS: 50,
            EGRESS_CIRCUIT_FAILURE_THRESHOLD: 3,
            EGRESS_CIRCUIT_OPEN_MS: 30_000,
        });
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

    it('normalizes empty optional secrets outside production', () => {
        expect(validateEnvironment({ WEBHOOK_SECRET: '   ', ADMIN_API_KEY: '' })).toEqual(
            expect.objectContaining({ WEBHOOK_SECRET: undefined, ADMIN_API_KEY: undefined }),
        );
    });

    it('accepts documented numeric boundaries', () => {
        expect(
            validateEnvironment({
                NODE_ENV: 'test',
                PORT: 65_535,
                WEBHOOK_SIGNATURE_TOLERANCE_MS: 86_400_000,
                EGRESS_TIMEOUT_MS: 120_000,
                EGRESS_SIMULATED_LATENCY_MS: 0,
                EGRESS_CIRCUIT_FAILURE_THRESHOLD: 100,
                EGRESS_CIRCUIT_OPEN_MS: 3_600_000,
                customSetting: 'preserved',
            }),
        ).toEqual(
            expect.objectContaining({
                NODE_ENV: 'test',
                PORT: 65_535,
                WEBHOOK_SIGNATURE_TOLERANCE_MS: 86_400_000,
                EGRESS_TIMEOUT_MS: 120_000,
                EGRESS_SIMULATED_LATENCY_MS: 0,
                EGRESS_CIRCUIT_FAILURE_THRESHOLD: 100,
                EGRESS_CIRCUIT_OPEN_MS: 3_600_000,
                customSetting: 'preserved',
            }),
        );
    });

    it('accepts both documented egress modes explicitly', () => {
        expect(validateEnvironment({ EGRESS_MODE: 'simulated' }).EGRESS_MODE).toBe('simulated');
        expect(validateEnvironment({ EGRESS_MODE: 'real' }).EGRESS_MODE).toBe('real');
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
        { REDIS_URL: 'not-a-url' },
        { EGRESS_MODE: 'unsafe' },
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
