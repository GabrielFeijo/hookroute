import { ApiAppModule } from '../api-app.module';
import { AppModule } from '../app.module';
import { WorkerAppModule } from '../worker-app.module';
import { EgressModule } from './egress/egress.module';
import { EventsModule } from './events/events.module';
import { IngestionModule } from './ingestion/ingestion.module';
import { ObservabilityModule } from './observability/observability.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueueModule } from './queue/queue.module';
import { TelemetryModule } from './telemetry/telemetry.module';
import { WorkersModule } from './workers/workers.module';

describe('Nest modules', () => {
    it('loads application and feature module classes', () => {
        expect(ApiAppModule).toBeDefined();
        expect(AppModule).toBeDefined();
        expect(WorkerAppModule).toBeDefined();
        expect(EgressModule).toBeDefined();
        expect(EventsModule).toBeDefined();
        expect(IngestionModule).toBeDefined();
        expect(ObservabilityModule).toBeDefined();
        expect(PrismaModule).toBeDefined();
        expect(QueueModule).toBeDefined();
        expect(TelemetryModule).toBeDefined();
        expect(WorkersModule).toBeDefined();
    });
});
