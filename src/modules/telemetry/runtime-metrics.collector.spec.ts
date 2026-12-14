const mockEnable = jest.fn();
const mockDisable = jest.fn();
const mockReset = jest.fn();
const mockPercentile = jest.fn().mockReturnValue(4_000_000);
let mockMean = 2_000_000;

const mockMonitorEventLoopDelay = jest.fn().mockImplementation(() => ({
    enable: mockEnable,
    disable: mockDisable,
    reset: mockReset,
    percentile: mockPercentile,
    get mean() {
        return mockMean;
    },
}));

const mockEventLoopUtilization = jest.fn();

jest.mock('node:perf_hooks', () => ({
    monitorEventLoopDelay: mockMonitorEventLoopDelay,
    performance: {
        eventLoopUtilization: mockEventLoopUtilization,
    },
}));

import { type BatchObservableCallback, metrics } from '@opentelemetry/api';
import { RuntimeMetricsCollector } from './runtime-metrics.collector';

describe('RuntimeMetricsCollector', () => {
    const gauges = new Map<string, { name: string }>();
    let registeredCallback: BatchObservableCallback | undefined;
    let registeredObservables: unknown[] = [];
    const addBatchObservableCallback = jest.fn((cb: BatchObservableCallback, observables: unknown[]) => {
        registeredCallback = cb;
        registeredObservables = observables;
    });
    const removeBatchObservableCallback = jest.fn();

    beforeEach(() => {
        gauges.clear();
        registeredCallback = undefined;
        registeredObservables = [];
        mockMean = 2_000_000;
        mockPercentile.mockReturnValue(4_000_000);
        mockEventLoopUtilization.mockReturnValue({ idle: 100, active: 10, utilization: 0.1 });
        jest.clearAllMocks();

        jest.spyOn(metrics, 'getMeter').mockReturnValue({
            createObservableGauge: jest.fn((name: string) => {
                const gauge = { name };
                gauges.set(name, gauge);
                return gauge;
            }),
            addBatchObservableCallback,
            removeBatchObservableCallback,
        } as unknown as ReturnType<typeof metrics.getMeter>);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('enables event loop histogram on init and cleans up on destroy', () => {
        const collector = new RuntimeMetricsCollector();

        expect(metrics.getMeter).toHaveBeenCalledWith('hookroute.runtime');
        expect(mockMonitorEventLoopDelay).toHaveBeenCalledWith({ resolution: 20 });
        expect(registeredObservables).toHaveLength(10);

        collector.onModuleInit();
        expect(mockEnable).toHaveBeenCalledTimes(1);

        collector.onModuleDestroy();
        expect(mockDisable).toHaveBeenCalledTimes(1);
        expect(removeBatchObservableCallback).toHaveBeenCalledWith(registeredCallback, registeredObservables);
    });

    it('observes V8 memory, event loop lag, ELU, active resources, and CPU ratio', () => {
        jest.spyOn(process, 'memoryUsage').mockReturnValue({
            rss: 100_000_000,
            heapTotal: 50_000_000,
            heapUsed: 30_000_000,
            external: 2_000_000,
            arrayBuffers: 1_000_000,
        });
        jest.spyOn(process, 'getActiveResourcesInfo').mockReturnValue(['TCPSocketWrap', 'Timeout', 'PipeWrap']);
        mockEventLoopUtilization
            .mockReturnValueOnce({ idle: 100, active: 10, utilization: 0.09 })
            .mockReturnValueOnce({ idle: 200, active: 35, utilization: 0.15 })
            .mockReturnValueOnce({ idle: 100, active: 25, utilization: 0.2 });

        const hrtimeSpy = jest
            .spyOn(process.hrtime, 'bigint')
            .mockReturnValueOnce(BigInt(1_000_000_000))
            .mockReturnValueOnce(BigInt(2_000_000_000));
        const cpuSpy = jest
            .spyOn(process, 'cpuUsage')
            .mockReturnValueOnce({ user: 1000, system: 500 })
            .mockReturnValueOnce({ user: 200_000, system: 50_000 })
            .mockReturnValueOnce({ user: 201_000, system: 50_500 });

        new RuntimeMetricsCollector();

        const observed = new Map<string, { value: number; attributes?: Record<string, unknown> }>();
        const observe = jest.fn((metric: unknown, value: number, attributes?: Record<string, unknown>) => {
            observed.set((metric as { name: string }).name, { value, attributes });
        });

        registeredCallback?.({ observe });

        expect(observed.get('nodejs.info')).toEqual({
            value: 1,
            attributes: { node_version: process.version },
        });
        expect(observed.get('nodejs.memory.heap.used.bytes')?.value).toBe(30_000_000);
        expect(observed.get('nodejs.memory.heap.total.bytes')?.value).toBe(50_000_000);
        expect(observed.get('nodejs.memory.rss.bytes')?.value).toBe(100_000_000);
        expect(observed.get('nodejs.memory.external.bytes')?.value).toBe(2_000_000);
        expect(observed.get('nodejs.eventloop.lag.mean.ms')?.value).toBe(2);
        expect(observed.get('nodejs.eventloop.lag.p99.ms')?.value).toBe(4);
        expect(mockPercentile).toHaveBeenCalledWith(99);
        expect(mockReset).toHaveBeenCalledTimes(1);
        expect(observed.get('nodejs.eventloop.utilization')?.value).toBe(0.2);
        expect(observed.get('nodejs.active.resources')?.value).toBe(3);
        expect(observed.get('process.cpu.usage')?.value).toBeCloseTo(0.25, 5);

        hrtimeSpy.mockReturnValueOnce(BigInt(2_000_000_000));
        mockMean = Number.NaN;
        mockPercentile.mockReturnValueOnce(Number.NaN);
        mockEventLoopUtilization
            .mockReturnValueOnce({ idle: 200, active: 35, utilization: 0.15 })
            .mockReturnValueOnce({ idle: 0, active: 0, utilization: 0 });
        cpuSpy.mockReturnValueOnce({ user: 0, system: 0 }).mockReturnValueOnce({ user: 201_000, system: 50_500 });

        observed.clear();
        registeredCallback?.({ observe });
        expect(observed.get('nodejs.eventloop.lag.mean.ms')?.value).toBe(0);
        expect(observed.get('nodejs.eventloop.lag.p99.ms')?.value).toBe(0);
        expect(observed.get('process.cpu.usage')?.value).toBe(0);
    });
});
