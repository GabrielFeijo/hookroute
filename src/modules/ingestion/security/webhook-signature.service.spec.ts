import { WebhookSignatureService } from './webhook-signature.service';

describe('WebhookSignatureService', () => {
    const rawBody = Buffer.from(JSON.stringify({ eventType: 'order.created', data: { id: 'abc-123' } }));

    afterEach(() => {
        delete process.env.WEBHOOK_SECRET;
        delete process.env.WEBHOOK_SIGNATURE_TOLERANCE_MS;
        jest.useRealTimers();
    });

    it('allows requests when no webhook secret is configured', () => {
        const service = new WebhookSignatureService();

        expect(service.verify(undefined, undefined, undefined)).toBe(true);
    });

    it('verifies a valid HMAC signature', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        const service = new WebhookSignatureService();
        const timestamp = String(Date.now());
        const signature = service.sign(rawBody, timestamp, 'top-secret');

        expect(service.verify(rawBody, timestamp, signature)).toBe(true);
    });

    it('reports whether signature enforcement is enabled', () => {
        const service = new WebhookSignatureService();
        expect(service.isSignatureRequired()).toBe(false);

        process.env.WEBHOOK_SECRET = 'top-secret';
        expect(service.isSignatureRequired()).toBe(true);
    });

    it('rejects requests missing signed fields', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        const service = new WebhookSignatureService();
        const timestamp = String(Date.now());
        const signature = service.sign(rawBody, timestamp, 'top-secret');
        const undefinedBodySignature = service.sign(undefined as any, timestamp, 'top-secret');
        const undefinedTimestampSignature = service.sign(rawBody, undefined as any, 'top-secret');

        expect(service.verify(undefined, timestamp, undefinedBodySignature)).toBe(false);
        expect(service.verify(rawBody, undefined, undefinedTimestampSignature)).toBe(false);
        expect(service.verify(rawBody, timestamp, undefined)).toBe(false);
        expect(service.verify(undefined, timestamp, signature)).toBe(false);
    });

    it('rejects invalid timestamp formats', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        const service = new WebhookSignatureService();
        const signature = service.sign(rawBody, 'not-a-number', 'top-secret');

        expect(service.verify(rawBody, 'not-a-number', signature)).toBe(false);
    });

    it('creates a sha256 hex signature', () => {
        const service = new WebhookSignatureService();
        const signature = service.sign(rawBody, '123', 'top-secret');

        expect(signature).toMatch(/^sha256=[a-f0-9]{64}$/);
    });

    it('can sign with an empty default secret when none is configured', () => {
        const service = new WebhookSignatureService();
        const timestamp = String(Date.now());

        expect(service.sign(rawBody, timestamp)).toBe(service.sign(rawBody, timestamp, ''));
    });

    it('uses timestamp dot body as the signed message', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        const service = new WebhookSignatureService();
        const timestamp = String(Date.now());
        const badDigest = service.sign(String(timestamp) + rawBody.toString('utf8'), '', 'top-secret');

        expect(service.verify(rawBody, timestamp, badDigest)).toBe(false);
    });

    it('requires the sha256 signature prefix', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        const service = new WebhookSignatureService();
        const timestamp = String(Date.now());
        const signature = service.sign(rawBody, timestamp, 'top-secret').replace('sha256=', '');

        expect(service.verify(rawBody, timestamp, signature)).toBe(false);
    });

    it('can sign with the configured default secret', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        const service = new WebhookSignatureService();
        const timestamp = String(Date.now());
        const signature = service.sign(rawBody, timestamp);

        expect(service.verify(rawBody, timestamp, signature)).toBe(true);
    });

    it('allows a timestamp exactly at the replay tolerance boundary', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        process.env.WEBHOOK_SIGNATURE_TOLERANCE_MS = '1000';
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        const service = new WebhookSignatureService();
        const timestamp = String(new Date('2026-07-18T00:00:00.000Z').getTime());
        const signature = service.sign(rawBody, timestamp, 'top-secret');

        expect(service.verify(rawBody, timestamp, signature)).toBe(true);
    });

    it('rejects invalid signatures', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        const service = new WebhookSignatureService();

        expect(service.verify(rawBody, String(Date.now()), 'sha256=bad')).toBe(false);
    });

    it('rejects timestamps outside the replay tolerance', () => {
        process.env.WEBHOOK_SECRET = 'top-secret';
        process.env.WEBHOOK_SIGNATURE_TOLERANCE_MS = '1000';
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:10.000Z'));
        const service = new WebhookSignatureService();
        const timestamp = String(new Date('2026-07-18T00:00:00.000Z').getTime());
        const signature = service.sign(rawBody, timestamp, 'top-secret');

        expect(service.verify(rawBody, timestamp, signature)).toBe(false);
    });
});
