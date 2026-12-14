import { type CanActivate, type ExecutionContext, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { StructuredLogger } from '../../../common/logger/structured.logger';
import { HookRouteMetricsService } from '../../telemetry/hookroute-metrics.service';
import { WebhookSignatureService } from './webhook-signature.service';

export type RawBodyRequest = Request & { rawBody?: Buffer };

@Injectable()
export class WebhookSignatureGuard implements CanActivate {
    constructor(
        private readonly signatureService: WebhookSignatureService,
        @Optional() private readonly metrics?: HookRouteMetricsService,
        @Optional() private readonly logger?: StructuredLogger,
    ) {}

    canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest<RawBodyRequest>();
        const timestamp = this.getSingleHeader(request, 'x-webhook-timestamp');
        const signature = this.getSingleHeader(request, 'x-webhook-signature');
        const rejectionReason = this.signatureService.rejectionReason(request.rawBody, timestamp, signature);

        if (rejectionReason !== null) {
            this.metrics?.signatureRejected(rejectionReason);
            this.logger?.warn('Webhook signature verification failed', {
                code_function: 'WebhookSignatureGuard.canActivate',
                reason: rejectionReason,
            });
            throw new UnauthorizedException('Invalid webhook signature.');
        }

        return true;
    }

    private getSingleHeader(request: Request, name: string): string | undefined {
        const value = request.headers[name];
        return Array.isArray(value) ? undefined : value;
    }
}
