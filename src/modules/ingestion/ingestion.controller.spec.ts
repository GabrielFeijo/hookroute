import { IngestionController } from './ingestion.controller';

describe('IngestionController', () => {
    it('delegates webhook payloads to the ingestion service', async () => {
        const response = { accepted: true, statusCode: 202 };
        const ingestionService = {
            ingest: jest.fn().mockResolvedValue(response),
        };
        const controller = new IngestionController(ingestionService as any);
        const payload = { eventType: 'order.created', data: { id: 'abc-123' } };

        await expect(controller.receive(payload as any)).resolves.toBe(response);
        expect(ingestionService.ingest).toHaveBeenCalledWith(payload);
    });
});
