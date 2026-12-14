import type { ExecutionContext } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import type { StructuredLogger } from '../logger/structured.logger';
import { AdminApiKeyGuard } from './admin-api-key.guard';

describe('AdminApiKeyGuard', () => {
    const validKey = 'admin-api-key-with-at-least-32-characters';
    const createContext = (header?: string | string[]) =>
        ({
            switchToHttp: () => ({
                getRequest: () => ({ headers: { 'x-admin-api-key': header } }),
            }),
        }) as ExecutionContext;

    afterEach(() => {
        delete process.env.ADMIN_API_KEY;
    });

    it('accepts the configured administrative API key via DI config or default AppConfigService', () => {
        const config = new AppConfigService({ ADMIN_API_KEY: validKey });
        const logger = { warn: jest.fn() };
        const guard = new AdminApiKeyGuard(config, logger as unknown as StructuredLogger);

        expect(guard.canActivate(createContext(validKey))).toBe(true);
        expect(logger.warn).not.toHaveBeenCalled();

        process.env.ADMIN_API_KEY = validKey;
        expect(new AdminApiKeyGuard().canActivate(createContext(validKey))).toBe(true);
    });

    it('rejects duplicate headers, missing headers, mismatched lengths, and invalid credentials with structured warning', () => {
        const config = new AppConfigService({ ADMIN_API_KEY: validKey });
        const logger = { warn: jest.fn() };
        const guard = new AdminApiKeyGuard(config, logger as unknown as StructuredLogger);

        expect(() => guard.canActivate(createContext([validKey, validKey]))).toThrow('Invalid administrative API key.');
        expect(() => guard.canActivate(createContext('short-key'))).toThrow('Invalid administrative API key.');
        expect(() => guard.canActivate(createContext('x'.repeat(validKey.length)))).toThrow(
            'Invalid administrative API key.',
        );
        expect(() => guard.canActivate(createContext())).toThrow('Invalid administrative API key.');

        expect(logger.warn).toHaveBeenCalledTimes(4);
        expect(logger.warn).toHaveBeenCalledWith('Rejected request with invalid administrative API key', {
            code_function: 'AdminApiKeyGuard.canActivate',
        });
    });

    it('fails closed when no administrative API key is configured', () => {
        const config = new AppConfigService({});
        expect(() => new AdminApiKeyGuard(config).canActivate(createContext(validKey))).toThrow(
            'Invalid administrative API key.',
        );
    });
});
