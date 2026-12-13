import { type EventLoopUtilization, type IntervalHistogram, monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
    type BatchObservableCallback,
    type BatchObservableResult,
    metrics,
    type Observable,
    type ObservableGauge,
} from '@opentelemetry/api';

@Injectable()
export class RuntimeMetricsCollector implements OnModuleInit, OnModuleDestroy {
    private readonly nodeInfoGauge: ObservableGauge;
    private readonly heapUsedGauge: ObservableGauge;
    private readonly heapTotalGauge: ObservableGauge;
    private readonly rssGauge: ObservableGauge;
    private readonly externalGauge: ObservableGauge;
    private readonly eventLoopLagMeanGauge: ObservableGauge;
    private readonly eventLoopLagP99Gauge: ObservableGauge;
    private readonly eventLoopUtilizationGauge: ObservableGauge;
    private readonly activeResourcesGauge: ObservableGauge;
    private readonly cpuUsageGauge: ObservableGauge;
    private readonly observables: Observable[];
    private readonly delayHistogram: IntervalHistogram;
    private readonly batchCallback: BatchObservableCallback;
    private previousElu: EventLoopUtilization;
    private previousCpu: NodeJS.CpuUsage;
    private previousCpuTimestampNs: bigint;

    constructor() {
        const meter = metrics.getMeter('hookroute.runtime');
        this.nodeInfoGauge = meter.createObservableGauge('nodejs.info');
        this.heapUsedGauge = meter.createObservableGauge('nodejs.memory.heap.used.bytes');
        this.heapTotalGauge = meter.createObservableGauge('nodejs.memory.heap.total.bytes');
        this.rssGauge = meter.createObservableGauge('nodejs.memory.rss.bytes');
        this.externalGauge = meter.createObservableGauge('nodejs.memory.external.bytes');
        this.eventLoopLagMeanGauge = meter.createObservableGauge('nodejs.eventloop.lag.mean.ms');
        this.eventLoopLagP99Gauge = meter.createObservableGauge('nodejs.eventloop.lag.p99.ms');
        this.eventLoopUtilizationGauge = meter.createObservableGauge('nodejs.eventloop.utilization');
        this.activeResourcesGauge = meter.createObservableGauge('nodejs.active.resources');
        this.cpuUsageGauge = meter.createObservableGauge('process.cpu.usage');

        this.observables = [
            this.nodeInfoGauge,
            this.heapUsedGauge,
            this.heapTotalGauge,
            this.rssGauge,
            this.externalGauge,
            this.eventLoopLagMeanGauge,
            this.eventLoopLagP99Gauge,
            this.eventLoopUtilizationGauge,
            this.activeResourcesGauge,
            this.cpuUsageGauge,
        ];

        this.delayHistogram = monitorEventLoopDelay({ resolution: 20 });
        this.previousElu = performance.eventLoopUtilization();
        this.previousCpu = process.cpuUsage();
        this.previousCpuTimestampNs = process.hrtime.bigint();

        this.batchCallback = (result: BatchObservableResult) => {
            this.collect(result);
        };
        meter.addBatchObservableCallback(this.batchCallback, this.observables);
    }

    onModuleInit() {
        this.delayHistogram.enable();
    }

    onModuleDestroy() {
        this.delayHistogram.disable();
        metrics.getMeter('hookroute.runtime').removeBatchObservableCallback(this.batchCallback, this.observables);
    }

    private collect(result: BatchObservableResult) {
        result.observe(this.nodeInfoGauge, 1, { node_version: process.version });

        const memory = process.memoryUsage();
        result.observe(this.heapUsedGauge, memory.heapUsed);
        result.observe(this.heapTotalGauge, memory.heapTotal);
        result.observe(this.rssGauge, memory.rss);
        result.observe(this.externalGauge, memory.external);

        const meanMs = Number.isFinite(this.delayHistogram.mean) ? this.delayHistogram.mean / 1_000_000 : 0;
        const p99Raw = this.delayHistogram.percentile(99);
        const p99Ms = Number.isFinite(p99Raw) ? p99Raw / 1_000_000 : 0;
        this.delayHistogram.reset();

        result.observe(this.eventLoopLagMeanGauge, Math.max(0, meanMs));
        result.observe(this.eventLoopLagP99Gauge, Math.max(0, p99Ms));

        const currentElu = performance.eventLoopUtilization();
        const deltaElu = performance.eventLoopUtilization(currentElu, this.previousElu);
        this.previousElu = currentElu;
        result.observe(this.eventLoopUtilizationGauge, deltaElu.utilization);

        const resources = process.getActiveResourcesInfo();
        result.observe(this.activeResourcesGauge, resources.length);

        const nowNs = process.hrtime.bigint();
        const elapsedMicros = Number(nowNs - this.previousCpuTimestampNs) / 1000;
        const cpuDelta = process.cpuUsage(this.previousCpu);
        this.previousCpu = process.cpuUsage();
        this.previousCpuTimestampNs = nowNs;

        const cpuRatio = elapsedMicros > 0 ? (cpuDelta.user + cpuDelta.system) / elapsedMicros : 0;
        result.observe(this.cpuUsageGauge, Math.max(0, cpuRatio));
    }
}
