import { z } from 'zod';

const optionalSecret = z.preprocess(
    (value) => (typeof value === 'string' && value.trim().length === 0 ? undefined : value),
    z.string().min(32).optional(),
);

const environmentSchema = z
    .object({
        NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
        PORT: z.coerce.number().int().min(1).max(65535).default(3000),
        DATABASE_URL: z.url().default('postgresql://postgres:postgres@localhost:5432/hookroute?schema=public'),
        REDIS_URL: z.url().default('redis://localhost:6379'),
        WEBHOOK_SECRET: optionalSecret,
        WEBHOOK_SIGNATURE_TOLERANCE_MS: z.coerce.number().int().positive().max(86_400_000).default(300_000),
        ADMIN_API_KEY: optionalSecret,
        EGRESS_MODE: z.enum(['simulated', 'real']).default('simulated'),
        WEBHOOK_DESTINATION_BASE_URL: z.url().default('https://example.com/webhooks'),
        EGRESS_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(3_000),
        EGRESS_SIMULATED_LATENCY_MS: z.coerce.number().int().nonnegative().max(120_000).default(50),
        EGRESS_CIRCUIT_FAILURE_THRESHOLD: z.coerce.number().int().positive().max(100).default(3),
        EGRESS_CIRCUIT_OPEN_MS: z.coerce.number().int().positive().max(3_600_000).default(30_000),
    })
    .passthrough()
    .superRefine((environment, context) => {
        if (environment.NODE_ENV !== 'production') {
            return;
        }

        if (!environment.WEBHOOK_SECRET) {
            context.addIssue({
                code: 'custom',
                path: ['WEBHOOK_SECRET'],
                message: 'WEBHOOK_SECRET is required in production and must contain at least 32 characters.',
            });
        }

        if (!environment.ADMIN_API_KEY) {
            context.addIssue({
                code: 'custom',
                path: ['ADMIN_API_KEY'],
                message: 'ADMIN_API_KEY is required in production and must contain at least 32 characters.',
            });
        }
    });

export type Environment = z.infer<typeof environmentSchema>;

export function validateEnvironment(configuration: Record<string, unknown>): Environment {
    const result = environmentSchema.safeParse(configuration);

    if (!result.success) {
        const details = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
        throw new Error(`Invalid environment configuration: ${details}`);
    }

    return result.data;
}
