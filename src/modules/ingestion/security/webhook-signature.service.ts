import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';

@Injectable()
export class WebhookSignatureService {
    private readonly toleranceMs = Number(process.env.WEBHOOK_SIGNATURE_TOLERANCE_MS ?? 300000);

    isSignatureRequired() {
        return Boolean(process.env.WEBHOOK_SECRET);
    }

    verify(rawBody: Buffer | undefined, timestamp: string | undefined, signature: string | undefined) {
        const secret = process.env.WEBHOOK_SECRET;
        if (!secret) {
            return true;
        }

        if (!rawBody) {
            return false;
        }

        // Stryker disable next-line ConditionalExpression,BlockStatement: missing timestamp is also rejected by the Number.isFinite guard below.
        if (!timestamp) {
            return false;
        }

        if (!signature) {
            return false;
        }

        const timestampMs = Number(timestamp);
        if (!Number.isFinite(timestampMs)) {
            return false;
        }

        if (Math.abs(Date.now() - timestampMs) > this.toleranceMs) {
            return false;
        }

        const expected = this.sign(rawBody, timestamp, secret);
        return this.safeCompare(signature, expected);
    }

    sign(rawBody: Buffer | string, timestamp: string, secret = process.env.WEBHOOK_SECRET ?? '') {
        const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
        const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

        return `sha256=${digest}`;
    }

    private safeCompare(received: string, expected: string) {
        const receivedBuffer = Buffer.from(received, 'utf8');
        const expectedBuffer = Buffer.from(expected, 'utf8');

        if (receivedBuffer.length !== expectedBuffer.length) {
            return false;
        }

        return timingSafeEqual(receivedBuffer, expectedBuffer);
    }
}
