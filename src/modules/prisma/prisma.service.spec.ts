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

import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        delete process.env.DATABASE_URL;
        mockPrismaPg.mockImplementation((options) => ({ adapterOptions: options }));
        mockConnect.mockResolvedValue(undefined);
        mockDisconnect.mockResolvedValue(undefined);
    });

    it('configures Prisma with the default database URL', () => {
        const service = new PrismaService() as PrismaService & { options: unknown };

        expect(mockPrismaPg).toHaveBeenCalledWith({
            connectionString: 'postgresql://postgres:postgres@localhost:5432/hookroute',
        });
        expect(mockPrismaClient).toHaveBeenCalledWith({
            adapter: {
                adapterOptions: { connectionString: 'postgresql://postgres:postgres@localhost:5432/hookroute' },
            },
        });
        expect(service.options).toEqual({
            adapter: {
                adapterOptions: { connectionString: 'postgresql://postgres:postgres@localhost:5432/hookroute' },
            },
        });
    });

    it('uses DATABASE_URL and connects during module lifecycle', async () => {
        process.env.DATABASE_URL = 'postgresql://user:pass@db:5432/hookroute';
        const service = new PrismaService();

        await service.onModuleInit();
        await service.onModuleDestroy();

        expect(mockPrismaPg).toHaveBeenCalledWith({
            connectionString: 'postgresql://user:pass@db:5432/hookroute',
        });
        expect(mockConnect).toHaveBeenCalled();
        expect(mockDisconnect).toHaveBeenCalled();
    });
});
