import { AppConfigService } from '../../../config/app-config.service';
import { SignatureRejectionReason } from '../../../domain/enums';
import { WebhookSignatureService } from './webhook-signature.service';

describe('WebhookSignatureService', () => {
    const rawBody = Buffer.from(JSON.stringify({ eventType: 'order.created', data: { id: 'abc-123' } }));
    const secret = 'webhook-secret-with-at-least-32-characters';

    afterEach(() => {
        delete process.env.WEBHOOK_SECRET;
        delete process.env.WEBHOOK_SIGNATURE_TOLERANCE_MS;
        jest.useRealTimers();
    });

    it('allows requests when no webhook secret is configured', () => {
        const service = new WebhookSignatureService(new AppConfigService({}));

        expect(service.isSignatureRequired()).toBe(false);
        expect(service.rejectionReason(undefined, undefined, undefined)).toBeNull();
        expect(service.verify(undefined, undefined, undefined)).toBe(true);
    });

    it('verifies valid raw Buffer signatures without UTF-8 re-encoding corruption', () => {
        const config = new AppConfigService({ WEBHOOK_SECRET: secret });
        const service = new WebhookSignatureService(config);
        const binaryPayload = Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0xff, 0xfe, 0x7d]);
        const timestamp = String(Date.now());
        const signature = service.sign(binaryPayload, timestamp);

        expect(service.isSignatureRequired()).toBe(true);
        expect(service.rejectionReason(binaryPayload, timestamp, signature)).toBeNull();
        expect(service.verify(binaryPayload, timestamp, signature)).toBe(true);
    });

    it('uses default AppConfigService and empty fallback secret when signing unconfigured', () => {
        const service = new WebhookSignatureService();
        const timestamp = String(Date.now());

        expect(service.sign(rawBody, timestamp)).toBe(service.sign(rawBody.toString('utf8'), timestamp, ''));
        expect(service.sign(rawBody, timestamp, secret)).toMatch(/^sha256=[a-f0-9]{64}$/);
    });

    it('returns MISSING_HEADERS when rawBody, timestamp, or signature is absent or empty', () => {
        const service = new WebhookSignatureService(new AppConfigService({ WEBHOOK_SECRET: secret }));
        const timestamp = String(Date.now());
        const signature = service.sign(rawBody, timestamp, secret);

        expect(service.rejectionReason(undefined, timestamp, signature)).toBe(SignatureRejectionReason.MISSING_HEADERS);
        expect(service.rejectionReason(Buffer.alloc(0), timestamp, signature)).toBe(
            SignatureRejectionReason.MISSING_HEADERS,
        );
        expect(service.rejectionReason(rawBody, undefined, signature)).toBe(SignatureRejectionReason.MISSING_HEADERS);
        expect(service.rejectionReason(rawBody, '', signature)).toBe(SignatureRejectionReason.MISSING_HEADERS);
        expect(service.rejectionReason(rawBody, timestamp, undefined)).toBe(SignatureRejectionReason.MISSING_HEADERS);
        expect(service.rejectionReason(rawBody, timestamp, '')).toBe(SignatureRejectionReason.MISSING_HEADERS);
        expect(service.verify(undefined, timestamp, signature)).toBe(false);
    });

    it('returns MALFORMED_TIMESTAMP for blank or non-numeric timestamps', () => {
        const service = new WebhookSignatureService(new AppConfigService({ WEBHOOK_SECRET: secret }));

        expect(service.rejectionReason(rawBody, '   ', 'sha256=abc')).toBe(
            SignatureRejectionReason.MALFORMED_TIMESTAMP,
        );
        expect(service.rejectionReason(rawBody, 'not-a-number', 'sha256=abc')).toBe(
            SignatureRejectionReason.MALFORMED_TIMESTAMP,
        );
        expect(service.rejectionReason(rawBody, 'Infinity', 'sha256=abc')).toBe(
            SignatureRejectionReason.MALFORMED_TIMESTAMP,
        );
    });

    it('enforces replay tolerance boundaries accurately', () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        const service = new WebhookSignatureService(
            new AppConfigService({
                WEBHOOK_SECRET: secret,
                WEBHOOK_SIGNATURE_TOLERANCE_MS: '1000',
            }),
        );

        const boundaryTimestamp = String(new Date('2026-07-18T00:00:00.000Z').getTime());
        const boundarySignature = service.sign(rawBody, boundaryTimestamp, secret);
        expect(service.rejectionReason(rawBody, boundaryTimestamp, boundarySignature)).toBeNull();

        const expiredTimestamp = String(new Date('2026-07-17T23:59:59.999Z').getTime());
        const expiredSignature = service.sign(rawBody, expiredTimestamp, secret);
        expect(service.rejectionReason(rawBody, expiredTimestamp, expiredSignature)).toBe(
            SignatureRejectionReason.TIMESTAMP_OUT_OF_TOLERANCE,
        );
    });

    it('returns SIGNATURE_MISMATCH for altered payloads, missing prefixes, wrong lengths, or dot boundary shifts', () => {
        const service = new WebhookSignatureService(new AppConfigService({ WEBHOOK_SECRET: secret }));
        const timestamp = String(Date.now());
        const validSignature = service.sign(rawBody, timestamp, secret);
        const shiftedDigest = service.sign(`${timestamp}${rawBody.toString('utf8')}`, '', secret);

        expect(service.rejectionReason(rawBody, timestamp, 'sha256=short')).toBe(
            SignatureRejectionReason.SIGNATURE_MISMATCH,
        );
        expect(service.rejectionReason(rawBody, timestamp, validSignature.replace('sha256=', ''))).toBe(
            SignatureRejectionReason.SIGNATURE_MISMATCH,
        );
        expect(service.rejectionReason(rawBody, timestamp, shiftedDigest)).toBe(
            SignatureRejectionReason.SIGNATURE_MISMATCH,
        );
        expect(
            service.rejectionReason(Buffer.from('{"eventType":"tampered","data":{}}'), timestamp, validSignature),
        ).toBe(SignatureRejectionReason.SIGNATURE_MISMATCH);
    });
});
