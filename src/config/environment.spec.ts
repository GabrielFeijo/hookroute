import { validateEnvironment } from './environment';

describe('environment configuration', () => {
    it('applies safe local defaults and coerces numeric values', () => {
        expect(validateEnvironment({ PORT: '4000', EGRESS_TIMEOUT_MS: '5000' })).toEqual(
            expect.objectContaining({
                NODE_ENV: 'development',
                PORT: 4000,
                EGRESS_MODE: 'simulated',
                EGRESS_TIMEOUT_MS: 5000,
            }),
        );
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
        expect(validateEnvironment({ WEBHOOK_SECRET: '', ADMIN_API_KEY: '' })).toEqual(
            expect.objectContaining({ WEBHOOK_SECRET: undefined, ADMIN_API_KEY: undefined }),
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
    ])('rejects malformed configuration %#', (configuration) => {
        expect(() => validateEnvironment(configuration)).toThrow('Invalid environment configuration');
    });
});
