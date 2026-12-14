import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { WebhookEventStatus } from '../../../domain/enums';

export const WEBHOOK_EVENT_STATUSES: WebhookEventStatus[] = Object.values(WebhookEventStatus);

export class ListEventsQueryDto {
    @ApiPropertyOptional({ enum: WebhookEventStatus, example: WebhookEventStatus.DELIVERED })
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
