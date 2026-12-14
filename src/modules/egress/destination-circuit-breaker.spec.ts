import { CircuitState } from '../../domain/enums';
import { CircuitOpenError, DestinationCircuitBreaker } from './destination-circuit-breaker';

describe('DestinationCircuitBreaker', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('starts closed, opens at threshold, transitions to half_open after window, and closes on recovery', () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
        const onStateObserved = jest.fn();
        const onTransition = jest.fn();
        const breaker = new DestinationCircuitBreaker(2, 1000, { onStateObserved, onTransition });
        const destination = 'https://dest.example/webhooks';

        expect(breaker.assertPermitted(destination)).toBe(CircuitState.CLOSED);
        expect(onStateObserved).toHaveBeenCalledWith(destination, CircuitState.CLOSED);

        breaker.recordFailure(destination);
        expect(breaker.getSnapshot(destination)).toEqual({
            state: CircuitState.CLOSED,
            consecutiveFailures: 1,
            openedUntil: null,
        });
        expect(onTransition).not.toHaveBeenCalled();

        breaker.recordFailure(destination);
        expect(onTransition).toHaveBeenCalledWith(destination, CircuitState.CLOSED, CircuitState.OPEN);
        expect(breaker.getSnapshot(destination)).toEqual({
            state: CircuitState.OPEN,
            consecutiveFailures: 2,
            openedUntil: '2026-07-18T00:00:01.000Z',
        });

        expect(() => breaker.assertPermitted(destination)).toThrow(CircuitOpenError);
        expect(() => breaker.assertPermitted(destination)).toThrow(`Circuit breaker is open for ${destination}`);

        jest.setSystemTime(new Date('2026-07-18T00:00:01.000Z'));
        expect(breaker.assertPermitted(destination)).toBe(CircuitState.HALF_OPEN);
        expect(onTransition).toHaveBeenCalledWith(destination, CircuitState.OPEN, CircuitState.HALF_OPEN);

        breaker.recordFailure(destination);
        expect(onTransition).toHaveBeenCalledWith(destination, CircuitState.HALF_OPEN, CircuitState.OPEN);
        expect(breaker.getSnapshot(destination).state).toBe(CircuitState.OPEN);

        jest.setSystemTime(new Date('2026-07-18T00:00:02.000Z'));
        expect(breaker.assertPermitted(destination)).toBe(CircuitState.HALF_OPEN);

        breaker.recordSuccess(destination);
        expect(onTransition).toHaveBeenCalledWith(destination, CircuitState.HALF_OPEN, CircuitState.CLOSED);
        expect(breaker.getSnapshot(destination)).toEqual({
            state: CircuitState.CLOSED,
            consecutiveFailures: 0,
            openedUntil: null,
        });
    });

    it('operates cleanly without callbacks and avoids duplicate OPEN->OPEN transitions', () => {
        const onTransition = jest.fn();
        const breaker = new DestinationCircuitBreaker(1, 5000, { onTransition });
        const destination = 'https://dest.example/no-dup';

        breaker.recordSuccess(destination);
        expect(onTransition).not.toHaveBeenCalled();

        breaker.recordFailure(destination);
        expect(onTransition).toHaveBeenCalledTimes(1);

        breaker.recordFailure(destination);
        expect(onTransition).toHaveBeenCalledTimes(1);

        const defaultCallbackBreaker = new DestinationCircuitBreaker(1, 1000);
        expect(defaultCallbackBreaker.assertPermitted(destination)).toBe(CircuitState.CLOSED);
        defaultCallbackBreaker.recordSuccess(destination);
        defaultCallbackBreaker.recordFailure(destination);
        expect(defaultCallbackBreaker.getSnapshot(destination).state).toBe(CircuitState.OPEN);
    });
});
