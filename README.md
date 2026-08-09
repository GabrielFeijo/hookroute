# 🚀 HookRoute - Backend de Webhooks Assíncronos

> Backend NestJS para ingestão, roteamento, auditoria e processamento assíncrono de webhooks com fila Redis/BullMQ, PostgreSQL, replay operacional, DLQ e observabilidade.

[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue?logo=typescript)](https://www.typescriptlang.org/)
[![NestJS](https://img.shields.io/badge/NestJS-11.1-red?logo=nestjs)](https://nestjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-blue?logo=postgresql)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7-red?logo=redis)](https://redis.io/)
[![Docker](https://img.shields.io/badge/Docker-Compose-blue?logo=docker)](https://www.docker.com/)
[![Jest](https://img.shields.io/badge/Jest-30.4-C21325?logo=jest)](https://jestjs.io/)

## 📋 Sobre o Projeto

O **HookRoute** é um backend para receber webhooks com baixa latência, registrar auditoria do ciclo de vida do evento, publicar o processamento em fila e despachar a entrega em um worker separado. A ingestão responde rapidamente com `202 Accepted`, enquanto o processamento pesado fica isolado em BullMQ/Redis.

A proposta do projeto é demonstrar uma arquitetura backend moderna, resiliente e fácil de operar, com separação real entre API, fila, worker, auditoria, egress, segurança e observabilidade.

---

## 🌐 Demonstração Local

| Serviço | URL | Descrição |
| --- | --- | --- |
| **API** | [localhost:3000/api](http://localhost:3000/api) | Prefixo principal da API HookRoute |
| **Swagger** | [localhost:3000/docs](http://localhost:3000/docs) | Documentação OpenAPI |
| **Health Check** | [localhost:3000/api/health](http://localhost:3000/api/health) | Saúde de banco e filas |
| **Métricas** | [localhost:3000/api/metrics](http://localhost:3000/api/metrics) | Contadores de filas e eventos |
| **PostgreSQL** | `localhost:5432` | Banco de dados local via Docker Compose |
| **Redis** | `localhost:6379` | Broker BullMQ local via Docker Compose |

---

## 🚀 Início Rápido

### Pré-requisitos

Certifique-se de ter instalado:

- [Node.js](https://nodejs.org/) 22 ou superior
- npm
- [Docker](https://www.docker.com/get-started)
- [Docker Compose](https://docs.docker.com/compose/)

### Instalação

1. **Clone o repositório**

   ```bash
   git clone https://github.com/GabrielFeijo/hookroute.git
   cd hookroute
   ```

2. **Instale as dependências**

   ```bash
   npm install
   ```

3. **Configure as variáveis de ambiente**

   ```bash
   cp .env.example .env
   ```

4. **Suba PostgreSQL e Redis**

   ```bash
   docker compose up -d
   ```

5. **Gere o Prisma Client**

   ```bash
   npx prisma generate
   ```

6. **Aplique as migrações**

   ```bash
   npx prisma migrate deploy
   ```

7. **Inicie API e worker em terminais separados**

   ```bash
   npm run start:dev:api
   ```

   ```bash
   npm run start:dev:worker
   ```

8. **Acesse a documentação**

   Abra [http://localhost:3000/docs](http://localhost:3000/docs) no navegador.

> **Nota:** `npm run start:dev` também inicia a aplicação em modo watch, mas para operação local mais próxima de produção prefira API e worker separados.

---

## 📦 Estrutura do Projeto

```text
hookroute/
├── prisma/
│   ├── schema.prisma              # Modelo WebhookEvent e configuração Prisma
│   └── migrations/                # Histórico de migrações PostgreSQL
│
├── src/
│   ├── common/
│   │   ├── http/                  # Correlation ID middleware
│   │   └── logger/                # Logger estruturado
│   │
│   ├── modules/
│   │   ├── egress/                # Dispatch externo, simulação e circuit breaker
│   │   ├── events/                # Auditoria, consultas, failures e replay
│   │   ├── ingestion/             # Recepção, validação, HMAC e publicação na fila
│   │   ├── observability/         # Health checks e métricas operacionais
│   │   ├── prisma/                # PrismaService e conexão com PostgreSQL
│   │   ├── queue/                 # BullMQ, fila principal, DLQ e métricas
│   │   └── workers/               # Worker de processamento de webhooks
│   │
│   ├── api-main.ts                # Entrada dedicada da API
│   ├── worker-main.ts             # Entrada dedicada do worker
│   ├── bootstrap-http.ts          # Bootstrap HTTP, Swagger, CORS e pipes
│   ├── api-app.module.ts          # Módulos da API
│   ├── worker-app.module.ts       # Módulos do worker
│   └── main.ts                    # Entrada agregada
│
├── docker-compose.yml             # PostgreSQL e Redis locais
├── package.json
├── nest-cli.json
├── jest.config.js
├── stryker.config.json
├── biome.json
└── README.md
```

---

## 🧱 Arquitetura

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
External Destination
```

### Módulos Principais

| Módulo | Responsabilidade |
| --- | --- |
| `ingestion` | Recebe webhooks, valida payload mínimo, aplica HMAC opcional, deduplica por `eventId` e publica na fila. |
| `queue` | Encapsula BullMQ, fila principal `webhook-events`, DLQ `webhook-events-dlq` e métricas. |
| `workers` | Processa jobs, atualiza lifecycle, executa egress e move falhas finais para DLQ. |
| `events` | Consulta eventos, lista falhas, persiste auditoria e reenfileira eventos salvos. |
| `egress` | Entrega payloads em modo simulado ou real, com timeout e circuit breaker. |
| `observability` | Expõe health checks e métricas operacionais. |
| `prisma` | Conecta NestJS ao PostgreSQL usando Prisma Client gerado em `generated/prisma`. |

---

## 🔧 Configuração de Ambiente

A API e o worker carregam automaticamente o arquivo `.env` na raiz do projeto ao iniciar. Depois de alterar qualquer variável, reinicie os processos `start:dev:api` e `start:dev:worker`.

```env
PORT=3000
NODE_ENV=development
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/hookroute?schema=public
REDIS_URL=redis://localhost:6379
WEBHOOK_SECRET=
WEBHOOK_SIGNATURE_TOLERANCE_MS=300000
ADMIN_API_KEY=change-this-local-admin-api-key-0001

EGRESS_MODE=simulated
WEBHOOK_DESTINATION_BASE_URL=https://example.com/webhooks
EGRESS_TIMEOUT_MS=3000
EGRESS_SIMULATED_LATENCY_MS=50
EGRESS_CIRCUIT_FAILURE_THRESHOLD=3
EGRESS_CIRCUIT_OPEN_MS=30000
```

| Variável | Descrição |
| --- | --- |
| `PORT` | Porta HTTP da API. |
| `DATABASE_URL` | Conexão PostgreSQL usada pelo Prisma. |
| `REDIS_URL` | Conexão Redis usada pelo BullMQ. |
| `WEBHOOK_SECRET` | Segredo opcional para validar assinatura HMAC. |
| `WEBHOOK_SIGNATURE_TOLERANCE_MS` | Janela de tolerância contra replay attack. |
| `ADMIN_API_KEY` | Chave enviada em `x-admin-api-key` para acessar eventos, replay e métricas. |
| `EGRESS_MODE` | Modo de entrega externa: `simulated` ou `real`. |
| `WEBHOOK_DESTINATION_BASE_URL` | URL base do destino externo de webhooks. |
| `EGRESS_TIMEOUT_MS` | Timeout da entrega externa. |
| `EGRESS_SIMULATED_LATENCY_MS` | Latência padrão da entrega simulada. |
| `EGRESS_CIRCUIT_FAILURE_THRESHOLD` | Falhas consecutivas até abrir o circuit breaker. |
| `EGRESS_CIRCUIT_OPEN_MS` | Tempo em que o circuit breaker permanece aberto. |

---

## 📝 Scripts Disponíveis

```bash
# Desenvolvimento
npm run start:dev           # Inicia a aplicação em watch mode
npm run start:dev:api       # Inicia apenas a API em watch mode
npm run start:dev:worker    # Inicia apenas o worker em watch mode

# Produção local
npm run build               # Gera Prisma Client, limpa dist e compila NestJS
npm run start               # Executa dist/src/main
npm run start:api           # Executa dist/src/api-main
npm run start:worker        # Executa dist/src/worker-main

# Prisma
npm run prisma:generate     # Gera Prisma Client

# Qualidade
npm run check               # Executa Biome em modo verificação
npm run check:fix           # Aplica correções seguras do Biome
npm run format              # Formata o projeto com Biome
npm run quality:check       # Biome + Jest em série + build
npm run quality:fix         # Aplica correções do Biome

# Testes
npm test                    # Executa testes unitários
npm run test:watch          # Executa Jest em modo watch
npm run test:cov            # Executa testes com cobertura
npm run test:mutation       # Executa Stryker completo
npm run test:mutation:quick # Executa Stryker em alvo menor
```

---

