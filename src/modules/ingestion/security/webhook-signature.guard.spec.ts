import type { ExecutionContext } from '@nestjs/common';
import type { StructuredLogger } from '../../../common/logger/structured.logger';
import { SignatureRejectionReason } from '../../../domain/enums';
import type { HookRouteMetricsService } from '../../telemetry/hookroute-metrics.service';
import { WebhookSignatureGuard } from './webhook-signature.guard';
import type { WebhookSignatureService } from './webhook-signature.service';

describe('WebhookSignatureGuard', () => {
    function createContext(request: unknown): ExecutionContext {
        return {
            switchToHttp: () => ({
                getRequest: () => request,
            }),
        } as unknown as ExecutionContext;
    }

    it('allows requests when rejectionReason returns null', () => {
        const signatureService = {
            rejectionReason: jest.fn().mockReturnValue(null),
        };
        const metrics = { signatureRejected: jest.fn() };
        const logger = { warn: jest.fn() };
        const guard = new WebhookSignatureGuard(
            signatureService as unknown as WebhookSignatureService,
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );
        const rawBody = Buffer.from('{}');
        const request = {
            rawBody,
            headers: {
                'x-webhook-timestamp': '123',
                'x-webhook-signature': 'sha256=abc',
            },
        };

        expect(guard.canActivate(createContext(request))).toBe(true);
        expect(signatureService.rejectionReason).toHaveBeenCalledWith(rawBody, '123', 'sha256=abc');
        expect(metrics.signatureRejected).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('rejects duplicate signature headers as undefined and records rejection metric and warning', () => {
        const signatureService = {
            rejectionReason: jest.fn().mockReturnValue(SignatureRejectionReason.MISSING_HEADERS),
        };
        const metrics = { signatureRejected: jest.fn() };
        const logger = { warn: jest.fn() };
        const guard = new WebhookSignatureGuard(
            signatureService as unknown as WebhookSignatureService,
            metrics as unknown as HookRouteMetricsService,
            logger as unknown as StructuredLogger,
        );
        const request = {
            headers: {
                'x-webhook-timestamp': ['123', '456'],
                'x-webhook-signature': ['sha256=abc', 'sha256=def'],
            },
        };

        expect(() => guard.canActivate(createContext(request))).toThrow('Invalid webhook signature.');
        expect(signatureService.rejectionReason).toHaveBeenCalledWith(undefined, undefined, undefined);
        expect(metrics.signatureRejected).toHaveBeenCalledWith(SignatureRejectionReason.MISSING_HEADERS);
        expect(logger.warn).toHaveBeenCalledWith('Webhook signature verification failed', {
            code_function: 'WebhookSignatureGuard.canActivate',
            reason: SignatureRejectionReason.MISSING_HEADERS,
        });
    });

    it('throws UnauthorizedException cleanly even without optional metrics or logger', () => {
        const signatureService = {
            rejectionReason: jest.fn().mockReturnValue(SignatureRejectionReason.SIGNATURE_MISMATCH),
        };
        const guard = new WebhookSignatureGuard(signatureService as unknown as WebhookSignatureService);

        expect(() => guard.canActivate(createContext({ headers: {} }))).toThrow('Invalid webhook signature.');
    });
});
