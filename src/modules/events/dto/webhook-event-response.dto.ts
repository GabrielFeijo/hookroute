import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { WebhookEventStatus } from '../event-audit.service';

export class WebhookEventResponseDto {
    @ApiProperty({ example: 'cmrqx4r2r0000nk2dqpeyx8q7' })
    id!: string;

    @ApiProperty({ example: 'order.created' })
    eventType!: string;

    @ApiProperty({ example: 'ingestion-api' })
    provider!: string;

    @ApiPropertyOptional({ example: '37' })
    jobId!: string | null;

    @ApiPropertyOptional({ example: 'evt_123' })
    idempotencyKey!: string | null;

    @ApiProperty({
        enum: ['received', 'queued', 'processing', 'delivered', 'failed', 'dead_lettered'],
        example: 'delivered',
    })
    status!: WebhookEventStatus;

    @ApiProperty({ type: 'object', additionalProperties: true })
    payload!: Record<string, unknown>;

    @ApiPropertyOptional({ example: 'Destination timeout' })
    lastError!: string | null;

    @ApiProperty({ example: '2026-07-18T22:08:22.778Z' })
    createdAt!: Date;

    @ApiProperty({ example: '2026-07-18T22:08:22.900Z' })
    updatedAt!: Date;
}

export class ListEventsResponseDto {
    @ApiProperty({ example: 1 })
    total!: number;

    @ApiProperty({ example: 25 })
    limit!: number;

    @ApiProperty({ example: 0 })
    offset!: number;

    @ApiProperty({ type: [WebhookEventResponseDto] })
    items!: WebhookEventResponseDto[];
}
