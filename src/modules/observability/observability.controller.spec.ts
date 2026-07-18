import { ObservabilityController } from './observability.controller';

describe('ObservabilityController', () => {
    it('returns health from service', async () => {
        const observabilityService = {
            health: jest.fn().mockResolvedValue({ status: 'ok' }),
            metrics: jest.fn(),
        };
        const controller = new ObservabilityController(observabilityService as any);

        await expect(controller.health()).resolves.toEqual({ status: 'ok' });
    });

    it('returns metrics from service', async () => {
        const observabilityService = {
            health: jest.fn(),
            metrics: jest.fn().mockResolvedValue({ events: { total: 1 } }),
        };
        const controller = new ObservabilityController(observabilityService as any);

        await expect(controller.metrics()).resolves.toEqual({ events: { total: 1 } });
    });
});
