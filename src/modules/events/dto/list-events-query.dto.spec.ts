import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListEventsQueryDto, WEBHOOK_EVENT_STATUSES } from './list-events-query.dto';

describe('ListEventsQueryDto', () => {
    it('exports all webhook event statuses', () => {
        expect(WEBHOOK_EVENT_STATUSES).toEqual([
            'received',
            'queued',
            'processing',
            'delivered',
            'failed',
            'dead_lettered',
        ]);
    });

    it('transforms and validates event list filters', async () => {
        const dto = plainToInstance(ListEventsQueryDto, {
            status: 'delivered',
            eventType: 'order.created',
            jobId: 'job-1',
            limit: '10',
            offset: '5',
        });

        await expect(validate(dto)).resolves.toHaveLength(0);
        expect(dto).toEqual({
            status: 'delivered',
            eventType: 'order.created',
            jobId: 'job-1',
            limit: 10,
            offset: 5,
        });
    });

    it('applies default pagination values', () => {
        const dto = new ListEventsQueryDto();

        expect(dto.limit).toBe(25);
        expect(dto.offset).toBe(0);
    });

    it('rejects invalid filters', async () => {
        const dto = plainToInstance(ListEventsQueryDto, {
            status: 'unknown',
            eventType: 42,
            jobId: 42,
            limit: 101,
            offset: -1,
        });

        await expect(validate(dto)).resolves.toHaveLength(5);
    });
});
