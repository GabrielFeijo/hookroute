import { WebhookWorker } from './webhook.worker';

describe('WebhookWorker', () => {
    afterEach(() => {
        delete process.env.WEBHOOK_DESTINATION_BASE_URL;
    });
    const queueService = {
        mainQueueName: 'webhook-events',
        getConnectionOptions: jest.fn(),
        enqueueToDeadLetterQueue: jest.fn(),
    };
    const eventAuditService = {
        markProcessing: jest.fn().mockResolvedValue(undefined),
        markDelivered: jest.fn().mockResolvedValue(undefined),
        markFailed: jest.fn().mockResolvedValue(undefined),
        markDeadLettered: jest.fn().mockResolvedValue(undefined),
    };

    it('transforms the payload and dispatches it to a target destination', async () => {
        const egressService = {
            dispatch: jest.fn().mockResolvedValue({ dispatched: true }),
        };

        const worker = new WebhookWorker(egressService as any, queueService as any, eventAuditService as any);

        const result = await worker.process({
            eventType: 'order.created',
            data: { id: 'abc-123' },
            source: 'ingestion-api',
            receivedAt: '2026-07-18T00:00:00.000Z',
            auditEventId: 'event-1',
        });

        expect(egressService.dispatch).toHaveBeenCalledWith(
            'https://example.com/webhooks/order.created',
            expect.objectContaining({ eventType: 'order.created' }),
        );
        expect(eventAuditService.markProcessing).toHaveBeenCalledWith('event-1');
        expect(eventAuditService.markDelivered).toHaveBeenCalledWith('event-1');
        expect(result).toEqual(
            expect.objectContaining({
                processed: true,
                delivered: true,
            }),
        );
    });

    it('uses a configured webhook destination base URL', async () => {
        process.env.WEBHOOK_DESTINATION_BASE_URL = 'https://webhook.site/test-endpoint/';
        const egressService = {
            dispatch: jest.fn().mockResolvedValue({ dispatched: true }),
        };
        const worker = new WebhookWorker(egressService as any, queueService as any, eventAuditService as any);

        await worker.process({
            eventType: 'payment.captured',
            data: { id: 'pay-123' },
        });

        expect(egressService.dispatch).toHaveBeenCalledWith(
            'https://webhook.site/test-endpoint/payment.captured',
            expect.objectContaining({ eventType: 'payment.captured' }),
        );
    });

    it('moves jobs to DLQ only after the final retry attempt', () => {
        const worker = new WebhookWorker({} as any, queueService as any, eventAuditService as any);

        expect(
            worker.shouldMoveToDeadLetterQueue({
                attemptsMade: 1,
                opts: { attempts: 5 },
            } as any),
        ).toBe(false);

        expect(
            worker.shouldMoveToDeadLetterQueue({
                attemptsMade: 5,
                opts: { attempts: 5 },
            } as any),
        ).toBe(true);
    });
});
