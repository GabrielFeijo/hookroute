import { z } from 'zod';
import { EgressMode } from '../domain/enums';

function parseOptionalBoolean(value: unknown) {
    if (value === undefined || value === null || value === '') {
        return undefined;
    }

    if (typeof value === 'boolean') {
        return value;
    }

    if (value === 'true') {
        return true;
    }

    if (value === 'false') {
        return false;
    }

    return value;
}

function createEnvironmentSchema() {
    const optionalSecret = z.preprocess(
        (value) => (typeof value === 'string' && value.trim().length === 0 ? undefined : value),
        z.string().min(32).optional(),
    );
    const optionalBoolean = z.preprocess(parseOptionalBoolean, z.boolean().optional());

    return z
        .object({
            NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
            PORT: z.coerce.number().int().min(1).max(65535).default(8080),
            WORKER_MANAGEMENT_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
            DATABASE_URL: z.url().default('postgresql://postgres:postgres@localhost:5432/hookroute?schema=public'),
            REDIS_URL: z.url().default('redis://localhost:6379'),
            WEBHOOK_SECRET: optionalSecret,
            WEBHOOK_SIGNATURE_TOLERANCE_MS: z.coerce.number().int().positive().max(86_400_000).default(300_000),
            ADMIN_API_KEY: optionalSecret,
            EGRESS_MODE: z.enum([EgressMode.SIMULATED, EgressMode.REAL]).default(EgressMode.SIMULATED),
            WEBHOOK_DESTINATION_BASE_URL: z.url().default('https://example.com/webhooks'),
            EGRESS_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(3_000),
            EGRESS_SIMULATED_LATENCY_MS: z.coerce.number().int().nonnegative().max(120_000).default(50),
            EGRESS_CIRCUIT_FAILURE_THRESHOLD: z.coerce.number().int().positive().max(100).default(3),
            EGRESS_CIRCUIT_OPEN_MS: z.coerce.number().int().positive().max(3_600_000).default(30_000),
            EGRESS_ALLOW_PAYLOAD_SIMULATION: optionalBoolean,
            OTEL_ENABLED: optionalBoolean,
            OTEL_EXPORTER_OTLP_ENDPOINT: z.url().default('http://localhost:4318'),
            OTEL_METRICS_EXPORT_INTERVAL_MS: z.coerce.number().int().min(1_000).max(300_000).default(10_000),
            HOOKROUTE_ENVIRONMENT: z.string().trim().min(1).default('local'),
        })
        .passthrough()
        .superRefine((environment, context) => {
            if (environment.NODE_ENV !== 'production') {
                return;
            }

            if (!environment.WEBHOOK_SECRET) {
                context.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['WEBHOOK_SECRET'],
                    message: 'WEBHOOK_SECRET is required in production and must contain at least 32 characters.',
                });
            }

            if (!environment.ADMIN_API_KEY) {
                context.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['ADMIN_API_KEY'],
                    message: 'ADMIN_API_KEY is required in production and must contain at least 32 characters.',
                });
            }
        })
        .transform((environment) => ({
            ...environment,
            EGRESS_ALLOW_PAYLOAD_SIMULATION:
                environment.EGRESS_ALLOW_PAYLOAD_SIMULATION ?? environment.NODE_ENV !== 'production',
            OTEL_ENABLED: environment.OTEL_ENABLED ?? environment.NODE_ENV !== 'test',
        }));
}

export type Environment = z.infer<ReturnType<typeof createEnvironmentSchema>>;

export function validateEnvironment(configuration: Record<string, unknown>): Environment {
    const result = createEnvironmentSchema().safeParse(configuration);

    if (!result.success) {
        const details = result.error.issues.map((issue) => `${String(issue.path[0])}: ${issue.message}`).join('; ');
        throw new Error(`Invalid environment configuration: ${details}`);
    }

    return result.data;
}
