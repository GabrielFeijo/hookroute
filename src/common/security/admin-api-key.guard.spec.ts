import type { ExecutionContext } from '@nestjs/common';
import { AdminApiKeyGuard } from './admin-api-key.guard';

describe('AdminApiKeyGuard', () => {
    const createContext = (header?: string | string[]) =>
        ({
            switchToHttp: () => ({
                getRequest: () => ({ headers: { 'x-admin-api-key': header } }),
            }),
        }) as ExecutionContext;

    afterEach(() => {
        delete process.env.ADMIN_API_KEY;
    });

    it('accepts the configured administrative API key', () => {
        process.env.ADMIN_API_KEY = 'admin-api-key-with-at-least-32-characters';

        expect(new AdminApiKeyGuard().canActivate(createContext(process.env.ADMIN_API_KEY))).toBe(true);
    });

    it('uses the first header value and rejects invalid credentials', () => {
        process.env.ADMIN_API_KEY = 'admin-api-key-with-at-least-32-characters';
        const guard = new AdminApiKeyGuard();

        expect(guard.canActivate(createContext([process.env.ADMIN_API_KEY, 'ignored']))).toBe(true);
        expect(() => guard.canActivate(createContext('wrong-key'))).toThrow('Invalid administrative API key.');
        expect(() => guard.canActivate(createContext())).toThrow('Invalid administrative API key.');
    });

    it('fails closed when no administrative API key is configured', () => {
        expect(() => new AdminApiKeyGuard().canActivate(createContext('any-key'))).toThrow(
            'Invalid administrative API key.',
        );
    });
});
