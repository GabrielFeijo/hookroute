import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';

export class WebhookIngestionDto {
    @ApiPropertyOptional({
        description: 'Identificador idempotente enviado pelo produtor do webhook.',
        example: 'evt_123',
    })
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    eventId?: string;

    @ApiProperty({
        description: 'Identificador do evento que está sendo recebido.',
        example: 'order.created',
    })
    @IsString()
    @IsNotEmpty()
    eventType!: string;

    @ApiProperty({
        description: 'Payload de negócio associado ao evento.',
        example: { id: 'abc-123', customerId: 'cus_001' },
        type: 'object',
        additionalProperties: true,
    })
    @IsObject()
    @IsNotEmpty()
    data!: Record<string, unknown>;
}
