import { timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';

@Injectable()
export class AdminApiKeyGuard implements CanActivate {
    canActivate(context: ExecutionContext) {
        const configuredApiKey = process.env.ADMIN_API_KEY;
        const request = context.switchToHttp().getRequest<Request>();
        const receivedApiKey = this.getHeader(request);

        if (!configuredApiKey || !receivedApiKey || !this.safeCompare(receivedApiKey, configuredApiKey)) {
            throw new UnauthorizedException('Invalid administrative API key.');
        }

        return true;
    }

    private getHeader(request: Request) {
        const value = request.headers['x-admin-api-key'];
        return Array.isArray(value) ? value[0] : value;
    }

    private safeCompare(received: string, expected: string) {
        const receivedBuffer = Buffer.from(received, 'utf8');
        const expectedBuffer = Buffer.from(expected, 'utf8');

        return receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);
    }
}
