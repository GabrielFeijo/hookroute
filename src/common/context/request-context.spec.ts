import { getLogContext, runWithLogContext, updateLogContext } from './request-context';

describe('request-context', () => {
    it('returns an empty object outside an active context', () => {
        updateLogContext({ correlationId: 'ignored' });
        expect(getLogContext()).toEqual({});
    });

    it('propagates, merges, and mutates nested async context attributes', async () => {
        await runWithLogContext({ correlationId: 'corr-1' }, async () => {
            expect(getLogContext()).toEqual({ correlationId: 'corr-1' });
            updateLogContext({ eventId: 'evt-1', jobId: 'job-1', attempt: 2 });
            await Promise.resolve();
            expect(getLogContext()).toEqual({
                correlationId: 'corr-1',
                eventId: 'evt-1',
                jobId: 'job-1',
                attempt: 2,
            });

            runWithLogContext({ attempt: 3 }, () => {
                expect(getLogContext()).toEqual({
                    correlationId: 'corr-1',
                    eventId: 'evt-1',
                    jobId: 'job-1',
                    attempt: 3,
                });
            });
        });
    });
});
