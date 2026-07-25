import { WebhookIngestionResponseDto } from './webhook-ingestion-response.dto';

describe('WebhookIngestionResponseDto', () => {
    it('can represent an ingestion response', () => {
        const dto = new WebhookIngestionResponseDto();

        dto.accepted = true;
        dto.duplicate = false;
        dto.statusCode = 202;
        dto.message = 'Payload received and queued for downstream processing.';
        dto.eventId = 'event-1';
        dto.jobId = 'job-1';
        dto.payload = { eventType: 'order.created' };

        expect(dto).toEqual({
            accepted: true,
            duplicate: false,
            statusCode: 202,
            message: 'Payload received and queued for downstream processing.',
            eventId: 'event-1',
            jobId: 'job-1',
            payload: { eventType: 'order.created' },
        });
    });
});
