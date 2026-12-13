import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { AppConfigService } from '../../../config/app-config.service';
import { SignatureRejectionReason } from '../../../domain/enums';

@Injectable()
export class WebhookSignatureService {
    private readonly config: AppConfigService;

    constructor(@Optional() config?: AppConfigService) {
        this.config = config ?? new AppConfigService();
    }

    isSignatureRequired() {
        return Boolean(this.config.webhookSecret);
    }

    rejectionReason(
        rawBody: Buffer | undefined,
        timestamp: string | undefined,
        signature: string | undefined,
    ): SignatureRejectionReason | null {
        const secret = this.config.webhookSecret;
        if (!secret) {
            return null;
        }

        if (!rawBody || rawBody.length === 0 || !timestamp || !signature) {
            return SignatureRejectionReason.MISSING_HEADERS;
        }

        if (timestamp.trim().length === 0) {
            return SignatureRejectionReason.MALFORMED_TIMESTAMP;
        }

        const timestampMs = Number(timestamp);
        if (!Number.isFinite(timestampMs)) {
            return SignatureRejectionReason.MALFORMED_TIMESTAMP;
        }

        if (Math.abs(Date.now() - timestampMs) > this.config.webhookSignatureToleranceMs) {
            return SignatureRejectionReason.TIMESTAMP_OUT_OF_TOLERANCE;
        }

        const expected = this.sign(rawBody, timestamp, secret);
        if (!this.safeCompare(signature, expected)) {
            return SignatureRejectionReason.SIGNATURE_MISMATCH;
        }

        return null;
    }

    verify(rawBody: Buffer | undefined, timestamp: string | undefined, signature: string | undefined) {
        return this.rejectionReason(rawBody, timestamp, signature) === null;
    }

    sign(rawBody: Buffer | string, timestamp: string, secret = this.config.webhookSecret ?? '') {
        const bodyBytes = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
        const digest = createHmac('sha256', secret).update(timestamp).update('.').update(bodyBytes).digest('hex');

        return `sha256=${digest}`;
    }

    private safeCompare(received: string, expected: string) {
        const receivedBuffer = Buffer.from(received);
        const expectedBuffer = Buffer.from(expected);

        if (receivedBuffer.length !== expectedBuffer.length) {
            return false;
        }

        return timingSafeEqual(receivedBuffer, expectedBuffer);
    }
}
