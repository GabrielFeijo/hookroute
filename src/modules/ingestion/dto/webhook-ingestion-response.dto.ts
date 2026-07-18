import { ApiProperty } from '@nestjs/swagger';

export class WebhookIngestionResponseDto {
    @ApiProperty({ example: true })
    accepted!: boolean;

    @ApiProperty({ example: false })
    duplicate!: boolean;

    @ApiProperty({ example: 202 })
    statusCode!: number;

    @ApiProperty({ example: 'Payload received and queued for downstream processing.' })
    message!: string;

    @ApiProperty({ example: 'cm123abc456def' })
    eventId?: string;

    @ApiProperty({ example: '1' })
    jobId!: string | number;

    @ApiProperty({
        description: 'Payload normalizado que foi enviado para processamento assíncrono.',
        example: {
            eventType: 'order.created',
            data: { id: 'abc-123' },
            receivedAt: '2026-07-18T00:00:00.000Z',
            source: 'ingestion-api',
        },
    })
    payload!: Record<string, unknown>;
}
