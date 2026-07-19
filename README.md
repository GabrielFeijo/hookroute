# HookRoute Backend

Backend em NestJS para roteamento, auditoria e processamento assíncrono de webhooks. A aplicação recebe eventos HTTP com baixa latência, registra o ciclo de vida do webhook, publica o trabalho em uma fila Redis/BullMQ e processa tudo de forma assíncrona em um worker separado.

A proposta do HookRoute é demonstrar arquitetura backend moderna com separação real entre ingestão, fila, processamento, auditoria, observabilidade, segurança por assinatura HMAC e uma suíte de testes endurecida com mutation testing.

## Por que este projeto é interessante

- Responde webhooks rapidamente com `202 Accepted`, mantendo a ingestão leve.
- Processa eventos de forma assíncrona com BullMQ e Redis.
- Persiste auditoria de lifecycle no PostgreSQL com Prisma.
- Evita duplicidade com `eventId`/`idempotencyKey`.
- Protege webhooks com assinatura HMAC opcional.
- Simula egress externo com timeout, status HTTP e circuit breaker.
- Expõe health check, métricas e Swagger.
- Mantém mutation score em 100% no núcleo de negócio configurado.

## Stack

- Node.js + TypeScript
- NestJS
- BullMQ + Redis
- PostgreSQL
- Prisma 7
- Swagger/OpenAPI
- Jest
- Stryker Mutator
- Docker Compose

## Arquitetura

```text
Client / Webhook Provider
        |
        v
Ingestion API
        |
        | 202 Accepted
        v
Event Audit + PostgreSQL
        |
        v
BullMQ / Redis
        |
        v
Worker Process
        |
        v
Egress Service + Circuit Breaker
        |
        v
External Destination Simulation
```

### Módulos principais

| Módulo          | Responsabilidade                                                                   |
| --------------- | ---------------------------------------------------------------------------------- |
| `ingestion`     | Receber webhooks, validar payload mínimo, aplicar idempotência e publicar na fila. |
| `queue`         | Encapsular BullMQ, fila principal, DLQ e métricas de fila.                         |
| `workers`       | Processar jobs, atualizar lifecycle e mover falhas finais para DLQ.                |
| `events`        | Consultar e persistir auditoria dos eventos recebidos.                             |
| `egress`        | Simular entrega externa com latência, status HTTP, timeout e circuit breaker.      |
| `observability` | Expor health check e métricas operacionais.                                        |
| `prisma`        | Conectar a aplicação ao PostgreSQL via Prisma Client.                              |

## Lifecycle dos eventos

Cada webhook pode passar pelos seguintes estados:

```text
received -> queued -> processing -> delivered
                         |
                         v
                       failed -> dead_lettered
```

A tabela `WebhookEvent` registra:

- `eventType`
- `provider`
- `jobId`
- `idempotencyKey`
- `payload`
- `status`
- `lastError`
- `createdAt`
- `updatedAt`

## Pré-requisitos

- Node.js 22+
- Docker e Docker Compose
- npm

## Como executar localmente

1. Instale as dependências:

```bash
npm install
```

2. Crie o arquivo `.env` a partir do exemplo:

```bash
cp .env.example .env
```

3. Suba PostgreSQL e Redis:

```bash
docker compose up -d
```

4. Gere o Prisma Client:

```bash
npx prisma generate
```

5. Rode a aplicação em modo desenvolvimento:

```bash
npm run start:dev
```

6. Acesse a documentação Swagger:

```text
http://localhost:3000/docs
```

## Variáveis de ambiente

A API e o worker carregam automaticamente o arquivo `.env` na raiz do projeto ao iniciar. Depois de alterar qualquer variável, reinicie os processos `start:dev:api` e `start:dev:worker`.

| Variável                           | Descrição                                        | Default                                                        |
| ---------------------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| `PORT`                             | Porta HTTP da API.                               | `3000`                                                         |
| `DATABASE_URL`                     | Conexão PostgreSQL usada pelo Prisma.            | `postgresql://postgres:postgres@localhost:5432/hookroute` |
| `REDIS_URL`                        | Conexão Redis usada pelo BullMQ.                 | `redis://localhost:6379`                                       |
| `WEBHOOK_SECRET`                   | Segredo opcional para validar assinatura HMAC.   | vazio                                                          |
| `WEBHOOK_SIGNATURE_TOLERANCE_MS`   | Janela de tolerância contra replay attack.       | `300000`                                                       |
| `EGRESS_MODE`                      | Modo de entrega externa: `simulated` ou `real`.  | `simulated`                                                    |
| `WEBHOOK_DESTINATION_BASE_URL`      | URL base do destino externo de webhooks.         | `https://example.com/webhooks`                                 |
| `EGRESS_TIMEOUT_MS`                | Timeout da entrega externa.                      | `3000`                                                         |
| `EGRESS_SIMULATED_LATENCY_MS`      | Latência padrão da entrega simulada.             | `50`                                                           |
| `EGRESS_CIRCUIT_FAILURE_THRESHOLD` | Falhas consecutivas até abrir o circuit breaker. | `3`                                                            |
| `EGRESS_CIRCUIT_OPEN_MS`           | Tempo em que o circuit breaker permanece aberto. | `30000`                                                        |

## Endpoints

### Ingestion

```http
POST /api/ingestion/webhooks
```

Recebe um webhook, valida a estrutura mínima, registra auditoria e publica um job na fila.

Exemplo:

```bash
curl -X POST http://localhost:3000/api/ingestion/webhooks \
  -H 'Content-Type: application/json' \
  -d '{
    "eventId": "evt_123",
    "eventType": "order.created",
    "data": {
      "id": "abc-123",
      "amount": 129.9
    }
  }'
```

Resposta esperada:

```json
{
	"accepted": true,
	"duplicate": false,
	"statusCode": 202,
	"message": "Payload received and queued for downstream processing.",
	"jobId": "...",
	"eventId": "..."
}
```

### Entrega de egress

O worker monta um destino com base em `WEBHOOK_DESTINATION_BASE_URL` e no `eventType`:

```text
{WEBHOOK_DESTINATION_BASE_URL}/{eventType}
```

Por padrão, `EGRESS_MODE=simulated` mantém a entrega simulada para desenvolvimento e testes. Para enviar para um webhook real, crie uma URL no webhook.site, RequestBin, n8n ou outro receptor HTTP e configure:

```env
EGRESS_MODE=real
WEBHOOK_DESTINATION_BASE_URL=https://webhook.site/seu-id-unico
```

Depois reinicie o worker. Um evento `order.created` será enviado por `POST` para:

```text
https://webhook.site/seu-id-unico/order.created
```

Mesmo em modo real, você ainda pode testar falhas, latência e circuit breaker enviando `simulate` dentro de `data`:

```bash
curl -X POST http://localhost:3000/api/ingestion/webhooks \
  -H 'Content-Type: application/json' \
  -d '{
    "eventType": "order.failed",
    "data": {
      "id": "abc-123",
      "simulate": {
        "delayMs": 10,
        "statusCode": 503
      }
    }
  }'
```

### Eventos

```http
GET /api/events
GET /api/events/failures
GET /api/events/:id
POST /api/events/:id/replay
```

Use esses endpoints para inspecionar auditoria, filtrar eventos por status, tipo, job, consultar falhas persistentes e reenfileirar um evento salvo para nova tentativa de processamento.

### Replay operacional

Quando um evento falhar ou cair em DLQ, reenfileire o payload salvo:

```bash
curl -X POST http://localhost:3000/api/events/<event-id>/replay
```

A resposta confirma que uma nova tentativa foi colocada na fila:

```json
{
  "replayed": true,
  "eventId": "event-1",
  "jobId": "job-2",
  "jobName": "webhook-event",
  "statusCode": 202,
  "message": "Event replay queued for downstream processing."
}
```

Esse endpoint transforma o HookRoute em uma ferramenta operacional: além de receber e auditar webhooks, ele permite recuperar eventos problemáticos sem inserir dados manualmente na fila.

### Observabilidade

```http
GET /api/health
GET /api/metrics
```

O health check verifica banco e filas. As métricas consolidam estado das filas e quantidade de eventos por status.

## Assinatura HMAC

Quando `WEBHOOK_SECRET` estiver definido, a API espera os headers:

```text
x-webhook-timestamp: timestamp em milissegundos
x-webhook-signature: sha256=<digest>
```

A assinatura é calculada sobre:

```text
{timestamp}.{rawBody}
```

Isso protege contra payload adulterado e reduz risco de replay usando a tolerância configurada em `WEBHOOK_SIGNATURE_TOLERANCE_MS`.

## Processos separados

A aplicação pode rodar API e worker juntos ou separados.

```bash
npm run start
npm run start:dev
```

Para escalar como serviços independentes:

```bash
npm run start:api
npm run start:worker
npm run start:dev:api
npm run start:dev:worker
```

Em produção, prefira API e worker separados para escalar ingestão e processamento de forma independente.

## Qualidade

Comandos principais:

```bash
npm test -- --runInBand
npm run build
npm run test:mutation
npm run test:mutation:quick
```

### Testes atuais

- Jest: 12 suítes e 88 testes.
- Build NestJS validado.
- Mutation testing com Stryker configurado no núcleo de negócio.

### Stryker Mutator

O projeto mantém mutation score de 100% no escopo configurado:

```text
All files: 100.00%
Survived: 0
No coverage: 0
```

Relatórios gerados:

```text
reports/mutation/mutation.html
reports/mutation/mutation.json
reports/stryker-incremental.json
```

O modo incremental está ativo para reaproveitar resultados de mutantes já avaliados:

```json
{
	"incremental": true,
	"incrementalFile": "reports/stryker-incremental.json"
}
```

## Scripts

| Comando                       | Descrição                                           |
| ----------------------------- | --------------------------------------------------- |
| `npm run start:dev`           | Sobe a aplicação em watch mode.                     |
| `npm run start:dev:api`       | Sobe apenas a API em watch mode.                    |
| `npm run start:dev:worker`    | Sobe apenas o worker em watch mode.                 |
| `npm run build`               | Compila a aplicação NestJS.                         |
| `npm test -- --runInBand`     | Executa a suíte Jest em série.                      |
| `npm run test:mutation`       | Executa Stryker completo com cache incremental.     |
| `npm run test:mutation:quick` | Executa Stryker em alvo menor para feedback rápido. |

## Estrutura de pastas

```text
src/
  common/
    http/
  modules/
    egress/
    events/
    ingestion/
    observability/
    prisma/
    queue/
    workers/
prisma/
  schema.prisma
generated/
  prisma/
reports/
  mutation/
```

## Notas de geração

O Prisma Client é gerado fora de `src`, em `generated/prisma`, para manter o código de aplicação separado de artefatos gerados. Durante o build, o Nest copia esse client para `dist/generated/prisma`, preservando os imports em runtime.

## Destaques técnicos

- Ingestão fina e rápida, sem processamento pesado na request.
- Idempotência por `eventId` para evitar jobs duplicados.
- Auditoria persistente de cada transição relevante.
- Replay operacional para reenfileirar eventos salvos por ID.
- DLQ para falhas finais após retries.
- Circuit breaker por destino para evitar chamadas repetidas quando o egress falha.
- Health e métricas prontos para operação local.
- Mutation testing como gate de qualidade com threshold 100.
