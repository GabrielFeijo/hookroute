# HookRoute — Backend Assíncrono de Webhooks (NestJS + BullMQ + Grafana LGTM)

> Motor de ingestão, fila, auditoria, resiliência e entrega assíncrona de webhooks em **NestJS 11 + BullMQ/Redis + PostgreSQL/Prisma**, com enums fortemente tipados, segurança HTTP endurecida, rastreamento distribuído W3C `traceparent` via **OpenTelemetry** e observabilidade full-stack provisionada com **Grafana LGTM** (`Loki`, `Grafana`, `Tempo` e `Mimir`) + carga automatizada em **k6**.

[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue?logo=typescript)](https://www.typescriptlang.org/)
[![NestJS](https://img.shields.io/badge/NestJS-11.1-red?logo=nestjs)](https://nestjs.com/)
[![OpenTelemetry](https://img.shields.io/badge/OpenTelemetry-OTLP-f5a800?logo=opentelemetry)](https://opentelemetry.io/)
[![Grafana](https://img.shields.io/badge/Grafana-LGTM-F46800?logo=grafana)](https://grafana.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-blue?logo=postgresql)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7-red?logo=redis)](https://redis.io/)
[![Jest](https://img.shields.io/badge/Jest-100%25%20Coverage-C21325?logo=jest)](https://jestjs.io/)

---

## Visão Geral e Destaques de Engenharia

O **HookRoute** separa estritamente a **API de ingestão** (`hookroute-api`, resposta imediata `202 Accepted`) do **worker de entrega** (`hookroute-worker`, consumo BullMQ, circuit breaker por destino, retentativas com backoff exponencial e Dead-Letter Queue):

- **Domínio e Telemetria Tipados por Enums (`src/domain/enums.ts`):** Eliminação completa de magic strings para ciclo de vida (`WebhookEventStatus`), estados do circuit breaker (`CircuitState`), modos de egress (`EgressMode`), saúde (`HealthStatus`), filas/jobs (`QueueName`, `JobName`) e dimensões de métricas/logs (`IngestionOutcome`, `DeliveryOutcome`, `SignatureRejectionReason`, `DeadLetterReason`, `EgressOutcome`, `ConsumeOutcome`).
- **Princípio da Responsabilidade Única (SRP):** Módulos coesos e independentes para máquina de estados de resiliência (`DestinationCircuitBreaker`), cliente HTTP outbound anti-SSRF (`EgressHttpClient`), normalização e extração W3C de envelopes BullMQ (`webhook-job-envelope.ts`), servidor de saúde dedicado do worker (`WorkerHealthServer`) e coletores de métricas (`HookRouteMetricsService`, `RuntimeMetricsCollector`, `PipelineGaugeCollector`).
- **Segurança Endurecida:**
  - Verificação HMAC-SHA256 executada diretamente sobre o `Buffer` bruto da requisição (`rawBody` real com limite de `1mb`), sem reconstrução sintética via `JSON.stringify` nem recodificação UTF-8.
  - Rejeição explícita de headers de segurança duplicados (`x-webhook-signature`, `x-webhook-timestamp`, `x-admin-api-key`) e ocultação de `x-powered-by`.
  - Proteção SSRF em entregas externas com `redirect: 'error'`, envio de `Idempotency-Key`, `X-Correlation-ID` e `traceparent` W3C, além de bloqueio de `payload.data.simulate` em produção (`EGRESS_ALLOW_PAYLOAD_SIMULATION=false` por padrão em `NODE_ENV=production`).
  - Proteção contra entregas duplicadas após replay operacional (`DeliveryOutcome.SUPERSEDED`) e propagação real de erros de persistência no PostgreSQL.
- **Observabilidade Full-Stack OpenTelemetry + Grafana LGTM:**
  - **Traces (Tempo):** Propagação W3C `traceparent` fim a fim (`POST /api/ingestion/webhooks` -> `enqueue webhook-event` `PRODUCER` -> BullMQ -> `consume webhook-event` `CONSUMER` -> `egress dispatch` `CLIENT`), gerando automaticamente o **Service Graph** e métricas RED.
  - **Metrics (Mimir):** Contadores OTLP (`*_total`), histogramas com buckets explícitos em milissegundos e gauges de pipeline (eventos por status, profundidade BullMQ, estado do circuit breaker) e runtime **Node.js V8 & libuv** (heap V8, RSS, memória externa C++, event loop lag `mean`/`p99`, Event Loop Utilization, handles ativos e CPU).
  - **Logs Estruturados (Loki):** `StructuredLogger` integrado a `AsyncLocalStorage` e OpenTelemetry Logs API, emitindo JSON enriquecido com `@timestamp`, `level`, `traceId`, `spanId`, `correlationId`, `eventId`, `jobId`, `attempt`, `code_function` e `outcome` com link direto para o trace no Tempo.

---

## Portas e Serviços Locais (Docker Compose)

| Serviço | URL / Porta | Descrição |
| --- | --- | --- |
| **API (`hookroute-api`)** | `http://localhost:8080/api` | API HTTP de ingestão, auditoria e replay |
| **Swagger / OpenAPI** | `http://localhost:8080/docs` | Documentação interativa da API |
| **API Health** | `http://localhost:8080/api/health` | Saúde do PostgreSQL e filas BullMQ |
| **Worker Health (`hookroute-worker`)** | `http://localhost:8081/health` | Endpoint de gerenciamento/saúde do worker |
| **Grafana (4 Dashboards)** | `http://localhost:3000` | UI LGTM (`admin` / `admin` ou acesso anônimo) |
| **OTel Collector** | `localhost:4317` (gRPC) / `4318` (HTTP) | Recepção OTLP e scrape de exporters |
| **Loki / Tempo / Mimir** | `localhost:3100` / `3200` / `9009` | Backends de logs, traces e métricas |
| **PostgreSQL / Redis** | `localhost:5432` / `6379` | Persistência relacional e broker BullMQ |

---

## Subindo a Stack Completa + Carga Real com `k6`

1. **Suba toda a infraestrutura, LGTM, migrações Prisma, API e Worker:**

   ```bash
   docker compose up -d --build
   ```

2. **Execute o gerador de tráfego multi-cenário (`k6`):**
   Exercita simultaneamente entregas saudáveis, destinos lentos, falhas `503`/`422`/timeout (acionando retentativas, abertura/recuperação do circuit breaker e DLQ), payloads duplicados por `eventId`, payloads inválidos (`400`), assinaturas HMAC inválidas (`401`) e replays operacionais (`SUPERSEDED`):

   ```bash
   K6_DURATION=60s docker compose --profile demo run --rm k6
   ```

3. **Audite automaticamente 100% dos painéis dos 4 dashboards via API do Grafana:**

   ```bash
   python3 -B observability/grafana/tools/verify_dashboards.py
   ```

4. **Explore os 4 Dashboards Provisionados no Grafana (`http://localhost:3000`):**
   - **HookRoute · Command Center** (`/d/hookroute-overview/hookroute-command-center`): 12 KPIs de SLO, throughput/latência de ingestão, filas BullMQ, retentativas por tentativa, circuit breaker, DLQ, heatmap do worker, traces lentos/com erro e logs críticos.
   - **HookRoute · Logs Explorer** (`/d/hookroute-logs/hookroute-logs-explorer`): Busca estruturada por `service`, `level`, `eventId`, `jobId`, `correlationId` e texto livre, resultados de entrega extraídos dos logs, top métodos emissores (`code_function`) e salto em 1 clique para o Tempo.
   - **HookRoute · Traces & Service Map** (`/d/hookroute-traces/hookroute-traces-service-map`): Grafo de serviços distribuído (`user -> hookroute-api -> hookroute-worker -> webhook-destination / postgres`), métricas RED derivadas de spans e tabelas TraceQL.
   - **HookRoute · Node.js V8 & Infrastructure** (`/d/hookroute-infra/hookroute-node-js-v8-infrastructure`): Heap V8, RSS/memória C++, Event Loop Lag (`mean` e `p99`), CPU & Event Loop Utilization, handles ativos do libuv, latência BullMQ/PostgreSQL, métricas do PostgreSQL, Redis e saúde interna do OTel Collector/Tempo/Mimir/Loki.

### Testando Entrega HTTPS Real (ex.: `webhook.site`)

```bash
DOCKER_EGRESS_MODE=real \
DOCKER_WEBHOOK_DESTINATION_BASE_URL=https://webhook.site/SEU-UUID \
docker compose up -d worker
```

Cada requisição HTTP `POST` enviada ao destino externo inclui `Content-Type: application/json`, `User-Agent: HookRoute/0.1.0`, `Idempotency-Key`, `X-Correlation-ID` e `traceparent` W3C.

---

## Desenvolvimento Local (Sem Containers para App)

```bash
npm install
cp .env.example .env
docker compose up -d postgres redis
npx prisma generate
npx prisma migrate deploy
npm run start:dev:api
npm run start:dev:worker
```

---

## Estrutura do Projeto

```text
hookroute/
├── prisma/
│   ├── schema.prisma                     # Modelo WebhookEvent (com correlationId e índices)
│   └── migrations/                       # Migrações versionadas PostgreSQL
├── observability/
│   ├── otel-collector/config.yaml        # Pipelines OTLP -> Tempo, Mimir e Loki + scrape infra
│   ├── loki/loki.yaml                    # Loki TSDB v13 com structured metadata OTLP
│   ├── tempo/tempo.yaml                  # Tempo com metrics-generator (service-graphs + span-metrics)
│   ├── mimir/mimir.yaml                  # Mimir single-binary com promoção de atributos OTel
│   ├── grafana/
│   │   ├── provisioning/                 # Datasources correlacionados (Mimir <-> Tempo <-> Loki)
│   │   ├── dashboards/                   # 4 dashboards JSON provisionados
│   │   └── tools/                        # Gerador declarativo e verificador automatizado de painéis
│   └── k6/traffic.js                     # Carga realista em 7 cenários simultâneos
├── src/
│   ├── common/
│   │   ├── context/request-context.ts    # Contexto assíncrono (AsyncLocalStorage)
│   │   ├── http/                         # Correlation ID, HTTP metrics middleware e ApiExceptionFilter
│   │   ├── logger/structured.logger.ts   # Logger JSON + OpenTelemetry Logs API
│   │   └── security/                     # AdminApiKeyGuard endurecido
│   ├── config/                           # Validação Zod + AppConfigService injetável global
│   ├── domain/enums.ts                   # Enums tipados de domínio, filas e telemetria
│   ├── observability/                    # Bootstrap do OpenTelemetry NodeSDK (traces, metrics, logs)
│   └── modules/
│       ├── egress/                       # EgressService, DestinationCircuitBreaker e EgressHttpClient
│       ├── events/                       # EventAuditService, EventReplayService e EventsController
│       ├── ingestion/                    # IngestionService, WebhookSignatureService (raw Buffer) e Guard
│       ├── observability/                # Health/Metrics endpoints e PipelineGaugeCollector
│       ├── prisma/                       # PrismaService com adapter-pg
│       ├── queue/                        # QueueService (BullMQ main queue + DLQ)
│       ├── telemetry/                    # HookRouteMetricsService, RuntimeMetricsCollector e shutdown OTel
│       └── workers/                      # WebhookWorker, envelope W3C e WorkerHealthServer (:8081)
├── Dockerfile.api                        # Multi-stage Alpine não-root (UID 10001) para API
├── Dockerfile.worker                     # Multi-stage Alpine não-root (UID 10001) para Worker
└── docker-compose.yml                    # Stack completa App + Postgres + Redis + Grafana LGTM + k6
```

---

## Qualidade e Testes

```bash
npm run check          # Verificação estática e formatação com Biome
npm test -- --runInBand --coverage
npm run build          # Geração Prisma Client + compilação NestJS
npm run quality:check  # Gate completo: Biome + Jest + Build
npm run test:mutation  # Testes de mutação com Stryker
```
