import { timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { AppConfigService } from '../../config/app-config.service';
import { StructuredLogger } from '../logger/structured.logger';

@Injectable()
export class AdminApiKeyGuard implements CanActivate {
    private readonly config: AppConfigService;

    constructor(
        @Optional() config?: AppConfigService,
        @Optional() private readonly logger?: StructuredLogger,
    ) {
        this.config = config ?? new AppConfigService();
    }

    canActivate(context: ExecutionContext) {
        const configuredApiKey = this.config.adminApiKey;
        const request = context.switchToHttp().getRequest<Request>();
        const receivedApiKey = this.getSingleHeader(request);

        if (!configuredApiKey || !receivedApiKey || !this.safeCompare(receivedApiKey, configuredApiKey)) {
            this.logger?.warn('Rejected request with invalid administrative API key', {
                code_function: 'AdminApiKeyGuard.canActivate',
            });
            throw new UnauthorizedException('Invalid administrative API key.');
        }

        return true;
    }

    private getSingleHeader(request: Request): string | undefined {
        const value = request.headers['x-admin-api-key'];
        return Array.isArray(value) ? undefined : value;
    }

    private safeCompare(received: string, expected: string) {
        const receivedBuffer = Buffer.from(received);
        const expectedBuffer = Buffer.from(expected);

        return receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);
    }
}
