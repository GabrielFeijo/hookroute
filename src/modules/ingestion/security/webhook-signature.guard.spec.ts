import { UnauthorizedException } from '@nestjs/common';
import { WebhookSignatureGuard } from './webhook-signature.guard';

describe('WebhookSignatureGuard', () => {
    function createContext(request: unknown) {
        return {
            switchToHttp: () => ({
                getRequest: () => request,
            }),
        } as any;
    }

    it('allows requests with valid signatures', () => {
        const signatureService = {
            verify: jest.fn().mockReturnValue(true),
        };
        const guard = new WebhookSignatureGuard(signatureService as any);
        const rawBody = Buffer.from('{}');
        const request = {
            rawBody,
            headers: {
                'x-webhook-timestamp': '123',
                'x-webhook-signature': 'sha256=abc',
            },
        };

        expect(guard.canActivate(createContext(request))).toBe(true);
        expect(signatureService.verify).toHaveBeenCalledWith(rawBody, '123', 'sha256=abc');
    });

    it('uses the first header value when duplicate headers are present', () => {
        const signatureService = {
            verify: jest.fn().mockReturnValue(true),
        };
        const guard = new WebhookSignatureGuard(signatureService as any);
        const request = {
            headers: {
                'x-webhook-timestamp': ['123', '456'],
                'x-webhook-signature': ['sha256=abc', 'sha256=def'],
            },
        };

        guard.canActivate(createContext(request));

        expect(signatureService.verify).toHaveBeenCalledWith(undefined, '123', 'sha256=abc');
    });

    it('rejects invalid signatures', () => {
        const signatureService = {
            verify: jest.fn().mockReturnValue(false),
        };
        const guard = new WebhookSignatureGuard(signatureService as any);

        expect(() => guard.canActivate(createContext({ headers: {} }))).toThrow(UnauthorizedException);
    });
});
