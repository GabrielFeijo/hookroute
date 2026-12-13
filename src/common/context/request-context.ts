import { AsyncLocalStorage } from 'node:async_hooks';

export type LogContextAttributes = {
    correlationId?: string;
    eventId?: string;
    jobId?: string;
    attempt?: number;
};

const storage = new AsyncLocalStorage<LogContextAttributes>();

export function runWithLogContext<T>(attributes: LogContextAttributes, callback: () => T): T {
    const existing = storage.getStore();
    return storage.run({ ...existing, ...attributes }, callback);
}

export function updateLogContext(attributes: LogContextAttributes): void {
    const store = storage.getStore();
    if (store) {
        Object.assign(store, attributes);
    }
}

export function getLogContext(): LogContextAttributes {
    return storage.getStore() ?? {};
}
