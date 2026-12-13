import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
    type BatchObservableCallback,
    type BatchObservableResult,
    metrics,
    type Observable,
    type ObservableGauge,
} from '@opentelemetry/api';
import { StructuredLogger } from '../../common/logger/structured.logger';
import { WebhookEventStatus } from '../../domain/enums';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';

@Injectable()
export class PipelineGaugeCollector implements OnModuleDestroy {
    private readonly eventsStoredGauge: ObservableGauge;
    private readonly queueJobsGauge: ObservableGauge;
    private readonly observables: Observable[];
    private readonly batchCallback: BatchObservableCallback;

    constructor(
        private readonly prisma: PrismaService,
        private readonly queueService: QueueService,
        private readonly logger: StructuredLogger,
    ) {
        const meter = metrics.getMeter('hookroute');
        this.eventsStoredGauge = meter.createObservableGauge('hookroute.events.stored');
        this.queueJobsGauge = meter.createObservableGauge('hookroute.queue.jobs');
        this.observables = [this.eventsStoredGauge, this.queueJobsGauge];

        this.batchCallback = async (result: BatchObservableResult) => {
            await this.collect(result);
        };
        meter.addBatchObservableCallback(this.batchCallback, this.observables);
    }

    onModuleDestroy() {
        metrics.getMeter('hookroute').removeBatchObservableCallback(this.batchCallback, this.observables);
    }

    private async collect(result: BatchObservableResult) {
        await Promise.all([this.collectStoredEvents(result), this.collectQueueJobs(result)]);
    }

    private async collectStoredEvents(result: BatchObservableResult) {
        try {
            const counts = new Map<string, number>();
            for (const status of Object.values(WebhookEventStatus)) {
                counts.set(status, 0);
            }

            const grouped = await this.prisma.webhookEvent.groupBy({
                by: ['status'],
                _count: { status: true },
            });

            for (const row of grouped) {
                counts.set(row.status, row._count.status);
            }

            for (const [status, count] of counts.entries()) {
                result.observe(this.eventsStoredGauge, count, { status });
            }
        } catch (error) {
            this.logger.warn('Failed to sample stored event gauges', {
                code_function: 'PipelineGaugeCollector.collectStoredEvents',
                error: error instanceof Error ? error.message : 'Unknown error',
            });
        }
    }

    private async collectQueueJobs(result: BatchObservableResult) {
        try {
            const queueMetrics = await this.queueService.getQueueMetrics();
            for (const [queue, states] of Object.entries(queueMetrics)) {
                for (const [state, count] of Object.entries(states)) {
                    result.observe(this.queueJobsGauge, count, { queue, state });
                }
            }
        } catch (error) {
            this.logger.warn('Failed to sample queue depth gauges', {
                code_function: 'PipelineGaugeCollector.collectQueueJobs',
                error: error instanceof Error ? error.message : 'Unknown error',
            });
        }
    }
}
