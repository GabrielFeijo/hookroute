import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('bootstrap-env', () => {
    const previousCwd = process.cwd();
    const previousValue = process.env.HOOKROUTE_ENV_TEST_VALUE;

    afterEach(() => {
        process.chdir(previousCwd);
        jest.resetModules();

        if (previousValue === undefined) {
            delete process.env.HOOKROUTE_ENV_TEST_VALUE;
        } else {
            process.env.HOOKROUTE_ENV_TEST_VALUE = previousValue;
        }
    });

    it('loads variables from the project .env file', async () => {
        const tempDir = mkdtempSync(join(tmpdir(), 'hookroute-env-'));
        process.chdir(tempDir);
        delete process.env.HOOKROUTE_ENV_TEST_VALUE;
        writeFileSync(join(tempDir, '.env'), 'HOOKROUTE_ENV_TEST_VALUE=loaded-from-dotenv\n');

        await import('./bootstrap-env');

        expect(process.env.HOOKROUTE_ENV_TEST_VALUE).toBe('loaded-from-dotenv');
        rmSync(tempDir, { recursive: true, force: true });
    });
});
