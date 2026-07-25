import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WebhookIngestionDto } from './webhook-ingestion.dto';

describe('WebhookIngestionDto', () => {
    it('accepts a valid webhook payload', async () => {
        const dto = plainToInstance(WebhookIngestionDto, {
            eventId: 'evt_123',
            eventType: 'order.created',
            data: { id: 'abc-123' },
        });

        await expect(validate(dto)).resolves.toHaveLength(0);
    });

    it('rejects invalid webhook payload fields', async () => {
        const dto = plainToInstance(WebhookIngestionDto, {
            eventId: '',
            eventType: '',
            data: 'not-object',
        });

        await expect(validate(dto)).resolves.toHaveLength(3);
    });
});
