import { StructuredLogger } from './structured.logger';

describe('StructuredLogger', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('writes structured info logs', () => {
        const logSpy = jest.spyOn(console, 'log').mockImplementation();
        const logger = new StructuredLogger();

        logger.info('Webhook queued', { jobId: 'job-1' });

        expect(logSpy).toHaveBeenCalledWith(
            JSON.stringify({ level: 'info', message: 'Webhook queued', jobId: 'job-1' }),
        );
    });

    it('writes structured error logs', () => {
        const errorSpy = jest.spyOn(console, 'error').mockImplementation();
        const logger = new StructuredLogger();

        logger.error('Webhook failed', { jobId: 'job-1' });

        expect(errorSpy).toHaveBeenCalledWith(
            JSON.stringify({ level: 'error', message: 'Webhook failed', jobId: 'job-1' }),
        );
    });
});
