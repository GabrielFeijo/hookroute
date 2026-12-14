import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WebhookEventStatus } from '../../../domain/enums';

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

    @ApiPropertyOptional({ example: '7c9e6679-7425-40de-944b-e07fc1f90ae7' })
    correlationId!: string | null;

    @ApiProperty({
        enum: WebhookEventStatus,
        example: WebhookEventStatus.DELIVERED,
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
