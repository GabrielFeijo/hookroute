import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { WebhookSignatureService } from './webhook-signature.service';

export type RawBodyRequest = Request & { rawBody?: Buffer };

@Injectable()
export class WebhookSignatureGuard implements CanActivate {
    constructor(private readonly signatureService: WebhookSignatureService) {}

    canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest<RawBodyRequest>();
        const timestamp = this.getHeader(request, 'x-webhook-timestamp');
        const signature = this.getHeader(request, 'x-webhook-signature');

        if (!this.signatureService.verify(request.rawBody, timestamp, signature)) {
            throw new UnauthorizedException('Invalid webhook signature.');
        }

        return true;
    }

    private getHeader(request: Request, name: string) {
        const value = request.headers[name];

        return Array.isArray(value) ? value[0] : value;
    }
}
