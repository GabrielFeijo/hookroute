import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { WebhookIngestionDto } from './dto/webhook-ingestion.dto';
import { WebhookIngestionResponseDto } from './dto/webhook-ingestion-response.dto';
import type { IngestionService } from './ingestion.service';
import { WebhookSignatureGuard } from './security/webhook-signature.guard';

@ApiTags('ingestion')
@Controller('ingestion')
export class IngestionController {
    constructor(private readonly ingestionService: IngestionService) {}

    @Post('webhooks')
    @HttpCode(202)
    @UseGuards(WebhookSignatureGuard)
    @ApiOperation({ summary: 'Recebe um webhook e publica o evento na fila de processamento' })
    @ApiHeader({
        name: 'x-webhook-timestamp',
        required: false,
        description: 'Unix timestamp em milissegundos usado na assinatura HMAC.',
    })
    @ApiHeader({
        name: 'x-webhook-signature',
        required: false,
        description: 'Assinatura HMAC no formato sha256=<hex>.',
    })
    @ApiBody({ type: WebhookIngestionDto })
    @ApiResponse({
        status: 202,
        description: 'Webhook aceito para processamento assíncrono.',
        type: WebhookIngestionResponseDto,
    })
    @ApiResponse({ status: 400, description: 'Payload inválido.' })
    @ApiResponse({ status: 401, description: 'Assinatura de webhook inválida.' })
    async receive(@Body() payload: WebhookIngestionDto) {
        return this.ingestionService.ingest(payload);
    }
}
