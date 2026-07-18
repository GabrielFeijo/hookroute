import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';

@Injectable()
export class ObservabilityService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly queueService: QueueService,
    ) { }

    async health() {
        const checks = await Promise.allSettled([
            this.checkDatabase(),
            this.checkQueues(),
        ]);
        const [database, queues] = checks.map((check) => {
            if (check.status === 'fulfilled') {
                return check.value;
            }

            return {
                status: 'down',
                message: check.reason instanceof Error ? check.reason.message : 'Unknown failure',
            };
        });
        const status = database.status === 'up' && queues.status === 'up' ? 'ok' : 'degraded';

        return {
            status,
            checkedAt: new Date().toISOString(),
            checks: {
                database,
                queues,
            },
        };
    }

    async metrics() {
        const [queueMetrics, eventMetrics] = await Promise.all([
            this.queueService.getQueueMetrics(),
            this.getEventMetrics(),
        ]);

        return {
            generatedAt: new Date().toISOString(),
            queues: queueMetrics,
            events: eventMetrics,
        };
    }

    private async checkDatabase() {
        await this.prisma.$queryRaw`SELECT 1`;

        return { status: 'up' };
    }

    private async checkQueues() {
        await this.queueService.getQueueMetrics();

        return { status: 'up' };
    }

    private async getEventMetrics() {
        const groupedStatuses = await this.prisma.webhookEvent.groupBy({
            by: ['status'],
            _count: { status: true },
        });
        const total = await this.prisma.webhookEvent.count();

        return {
            total,
            byStatus: groupedStatuses.reduce<Record<string, number>>((accumulator, item) => {
                accumulator[item.status] = item._count.status;

                return accumulator;
            }, {}),
        };
    }
}
