import { check, sleep } from 'k6';
import crypto from 'k6/crypto';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const ADMIN_API_KEY = __ENV.ADMIN_API_KEY || 'change-this-local-admin-api-key-0001';
const DURATION = __ENV.DURATION || '3m';
const WEBHOOK_SECRET = __ENV.WEBHOOK_SECRET || '';

const sent = new Counter('hookroute_k6_webhooks_sent');
const headers = { 'Content-Type': 'application/json' };
const adminHeaders = { 'x-admin-api-key': ADMIN_API_KEY };
const EVENT_TYPES = ['order.created', 'order.paid', 'invoice.issued', 'user.signup', 'payment.refunded'];

const scenarios = {
    healthy: {
        executor: 'constant-arrival-rate',
        exec: 'healthy',
        rate: 12,
        timeUnit: '1s',
        duration: DURATION,
        preAllocatedVUs: 20,
        maxVUs: 80,
    },
    slow_destination: {
        executor: 'constant-arrival-rate',
        exec: 'slow',
        rate: 2,
        timeUnit: '1s',
        duration: DURATION,
        preAllocatedVUs: 5,
        maxVUs: 30,
    },
    failing_destination: {
        executor: 'constant-arrival-rate',
        exec: 'failing',
        rate: 1,
        timeUnit: '1s',
        duration: DURATION,
        preAllocatedVUs: 5,
        maxVUs: 20,
        startTime: '5s',
    },
    duplicates: {
        executor: 'constant-arrival-rate',
        exec: 'duplicate',
        rate: 1,
        timeUnit: '1s',
        duration: DURATION,
        preAllocatedVUs: 3,
        maxVUs: 10,
    },
    invalid_requests: {
        executor: 'constant-arrival-rate',
        exec: 'invalid',
        rate: 1,
        timeUnit: '2s',
        duration: DURATION,
        preAllocatedVUs: 2,
        maxVUs: 5,
    },
    operators: {
        executor: 'constant-vus',
        exec: 'operator',
        vus: 1,
        duration: DURATION,
    },
};

if (WEBHOOK_SECRET) {
    scenarios.bad_signatures = {
        executor: 'constant-arrival-rate',
        exec: 'badSignature',
        rate: 1,
        timeUnit: '3s',
        duration: DURATION,
        preAllocatedVUs: 2,
        maxVUs: 5,
    };
}

export const options = {
    scenarios,
    thresholds: {
        'http_req_failed{scenario:healthy}': ['rate<0.01'],
        'http_req_duration{scenario:healthy}': ['p(95)<500'],
    },
};

function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

function pick(list) {
    return list[Math.floor(Math.random() * list.length)];
}

function signedHeaders(raw) {
    const extra = { 'x-correlation-id': `k6-${uuid()}` };
    if (WEBHOOK_SECRET) {
        const timestamp = String(Date.now());
        extra['x-webhook-timestamp'] = timestamp;
        extra['x-webhook-signature'] = `sha256=${crypto.hmac('sha256', WEBHOOK_SECRET, `${timestamp}.${raw}`, 'hex')}`;
    }
    return { ...headers, ...extra };
}

function post(body, tags) {
    sent.add(1);
    const raw = JSON.stringify(body);
    return http.post(`${BASE_URL}/api/ingestion/webhooks`, raw, { headers: signedHeaders(raw), tags });
}

export function healthy() {
    const res = post(
        {
            eventId: uuid(),
            eventType: pick(EVENT_TYPES),
            data: {
                orderId: uuid(),
                amount: Math.round(Math.random() * 50000) / 100,
                simulate: { delayMs: 10 + Math.floor(Math.random() * 120) },
            },
        },
        { kind: 'healthy' },
    );
    check(res, { 'accepted (202)': (r) => r.status === 202 });
}

export function slow() {
    const res = post(
        {
            eventId: uuid(),
            eventType: 'invoice.issued',
            data: { invoiceId: uuid(), simulate: { delayMs: 550 + Math.floor(Math.random() * 1200) } },
        },
        { kind: 'slow' },
    );
    check(res, { 'accepted (202)': (r) => r.status === 202 });
}

export function failing() {
    const roll = Math.random();
    const simulate = roll < 0.55 ? { statusCode: 503 } : roll < 0.8 ? { statusCode: 422 } : { delayMs: 5000 };
    const res = post(
        { eventId: uuid(), eventType: 'payment.failed', data: { reason: 'demo', simulate } },
        { kind: 'failing' },
    );
    check(res, { 'accepted (202)': (r) => r.status === 202 });
}

export function duplicate() {
    const eventId = `dup-${Math.floor(Math.random() * 40)}`;
    const res = post({ eventId, eventType: 'user.signup', data: { userId: eventId } }, { kind: 'duplicate' });
    check(res, { 'accepted (202)': (r) => r.status === 202 });
}

export function invalid() {
    const raw = JSON.stringify({ eventType: '', data: null, unexpected: true });
    const res = http.post(`${BASE_URL}/api/ingestion/webhooks`, raw, {
        headers: signedHeaders(raw),
        tags: { kind: 'invalid' },
    });
    check(res, { 'rejected (400)': (r) => r.status === 400 });
}

export function badSignature() {
    const raw = JSON.stringify({ eventId: uuid(), eventType: 'order.created', data: { forged: true } });
    const res = http.post(`${BASE_URL}/api/ingestion/webhooks`, raw, {
        headers: {
            ...headers,
            'x-correlation-id': `k6-forged-${uuid()}`,
            'x-webhook-timestamp': String(Date.now()),
            'x-webhook-signature': `sha256=${'0'.repeat(64)}`,
        },
        tags: { kind: 'bad_signature' },
    });
    check(res, { 'signature rejected (401)': (r) => r.status === 401 });
}

export function operator() {
    http.get(`${BASE_URL}/api/health`);
    http.get(`${BASE_URL}/api/metrics`, { headers: adminHeaders });
    const failures = http.get(`${BASE_URL}/api/events/failures?limit=10`, { headers: adminHeaders });
    if (failures.status === 200) {
        const items = failures.json('items') || [];
        if (items.length > 0 && Math.random() < 0.4) {
            const replay = http.post(`${BASE_URL}/api/events/${pick(items).id}/replay`, null, {
                headers: adminHeaders,
            });
            check(replay, { 'replay accepted (202)': (r) => r.status === 202 });
        }
    }
    http.get(`${BASE_URL}/api/events?status=delivered&limit=5`, { headers: adminHeaders });
    sleep(3);
}
