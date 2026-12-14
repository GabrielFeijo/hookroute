const mockPrismaPg = jest.fn();
const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
const mockPrismaClient = jest.fn().mockImplementation(function prismaClient(this: Record<string, unknown>, options) {
    this.options = options;
    this.$connect = mockConnect;
    this.$disconnect = mockDisconnect;
});

jest.mock('@prisma/adapter-pg', () => ({
    PrismaPg: mockPrismaPg,
}));

jest.mock('../../../generated/prisma', () => ({
    PrismaClient: mockPrismaClient,
}));

import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        delete process.env.DATABASE_URL;
        mockPrismaPg.mockImplementation((options) => ({ adapterOptions: options }));
        mockConnect.mockResolvedValue(undefined);
        mockDisconnect.mockResolvedValue(undefined);
    });

    it('configures Prisma with default AppConfigService database URL', () => {
        const service = new PrismaService() as PrismaService & { options: unknown };
        const defaultUrl = 'postgresql://postgres:postgres@localhost:5432/hookroute?schema=public';

        expect(mockPrismaPg).toHaveBeenCalledWith({
            connectionString: defaultUrl,
        });
        expect(mockPrismaClient).toHaveBeenCalledWith({
            adapter: {
                adapterOptions: { connectionString: defaultUrl },
            },
        });
        expect(service.options).toEqual({
            adapter: {
                adapterOptions: { connectionString: defaultUrl },
            },
        });
    });

    it('uses injected AppConfigService database URL and connects during module lifecycle', async () => {
        const config = new AppConfigService({ DATABASE_URL: 'postgresql://user:pass@db:5432/hookroute' });
        const service = new PrismaService(config);

        await service.onModuleInit();
        await service.onModuleDestroy();

        expect(mockPrismaPg).toHaveBeenCalledWith({
            connectionString: 'postgresql://user:pass@db:5432/hookroute',
        });
        expect(mockConnect).toHaveBeenCalledTimes(1);
        expect(mockDisconnect).toHaveBeenCalledTimes(1);
    });
});
