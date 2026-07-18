# AGENTS.md

## Project overview

This repository is HookRoute, a NestJS backend for a webhook engine and distributed jobs platform. The main goal is to receive events quickly, publish them to a queue, process them asynchronously, and keep the ingestion path lightweight.

## Architecture at a glance

- Ingestion module: receives webhook payloads and returns 202 Accepted after minimal validation.
- Queue module: publishes jobs to BullMQ/Redis.
- Workers module: processes queued jobs and performs downstream dispatching.
- Egress module: simulates delivery to external systems.
- Swagger is enabled for API documentation at /docs.

## Working conventions

- Keep the ingestion endpoint fast and thin; do not do heavy processing there.
- Prefer modular, dependency-injected design over monolithic services.
- When changing API behavior, update the corresponding DTOs and Swagger annotations.
- Prefer small, focused tests around ingress validation and worker behavior.
- Preserve the separation between API, queue, worker, and egress responsibilities.

## Common commands

- Start infrastructure: `docker compose up -d`
- Install dependencies: `npm install`
- Start local development server: `npm run start:dev`
- Run tests: `npm test -- --runInBand`
- Build the application: `npm run build`

## Important files

- [README.md](README.md)
- [src/app.module.ts](src/app.module.ts)
- [src/main.ts](src/main.ts)
- [src/modules/ingestion](src/modules/ingestion)
- [src/modules/queue](src/modules/queue)
- [src/modules/workers](src/modules/workers)
- [src/modules/egress](src/modules/egress)

## Notes for AI coding agents

- Favor incremental changes that preserve the current architecture.
- If you introduce new infrastructure or integrations, document them in the README and keep the modules aligned with the existing boundaries.
- For portfolio-quality work, keep the code readable, explainable, and resilient rather than over-engineered.
