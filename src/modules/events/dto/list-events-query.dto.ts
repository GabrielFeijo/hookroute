import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import type { WebhookEventStatus } from '../event-audit.service';

export const WEBHOOK_EVENT_STATUSES: WebhookEventStatus[] = [
    'received',
    'queued',
    'processing',
    'delivered',
    'failed',
    'dead_lettered',
];

export class ListEventsQueryDto {
    @ApiPropertyOptional({ enum: WEBHOOK_EVENT_STATUSES, example: 'delivered' })
    @IsOptional()
    @IsIn(WEBHOOK_EVENT_STATUSES)
    status?: WebhookEventStatus;

    @ApiPropertyOptional({ example: 'order.created' })
    @IsOptional()
    @IsString()
    eventType?: string;

    @ApiPropertyOptional({ example: '37' })
    @IsOptional()
    @IsString()
    jobId?: string;

    @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
    @IsOptional()
    @Transform(({ value }) => Number(value))
    @IsInt()
    @Min(1)
    @Max(100)
    limit?: number = 25;

    @ApiPropertyOptional({ minimum: 0, default: 0 })
    @IsOptional()
    @Transform(({ value }) => Number(value))
    @IsInt()
    @Min(0)
    offset?: number = 0;
}
