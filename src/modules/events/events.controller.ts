import { Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { EventReplayResponseDto } from './dto/event-replay-response.dto';
import type { ListEventsQueryDto } from './dto/list-events-query.dto';
import { ListEventsResponseDto, WebhookEventResponseDto } from './dto/webhook-event-response.dto';
import type { EventAuditService } from './event-audit.service';
import type { EventReplayService } from './event-replay.service';

@ApiTags('events')
@Controller('events')
export class EventsController {
    constructor(
        private readonly eventAuditService: EventAuditService,
        private readonly eventReplayService: EventReplayService,
    ) {}

    @Get()
    @ApiOperation({ summary: 'Lista eventos recebidos com filtros e paginação simples' })
    @ApiResponse({ status: 200, type: ListEventsResponseDto })
    async list(@Query() query: ListEventsQueryDto) {
        return this.eventAuditService.listEvents(query);
    }

    @Get('failures')
    @ApiOperation({ summary: 'Lista eventos com falha ou enviados para DLQ' })
    @ApiResponse({ status: 200, type: ListEventsResponseDto })
    async listFailures(@Query() query: ListEventsQueryDto) {
        return this.eventAuditService.listEvents({
            ...query,
            status: undefined,
            failureOnly: true,
        });
    }

    @Post(':id/replay')
    @ApiOperation({ summary: 'Reenfileira um evento salvo para nova tentativa de processamento' })
    @ApiParam({ name: 'id', example: 'cmrqx4r2r0000nk2dqpeyx8q7' })
    @ApiResponse({ status: 202, type: EventReplayResponseDto })
    @ApiResponse({ status: 400, description: 'Payload salvo não pode ser reenfileirado.' })
    @ApiResponse({ status: 404, description: 'Evento não encontrado.' })
    async replay(@Param('id') id: string) {
        return this.eventReplayService.replay(id);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Consulta um evento pelo identificador de auditoria' })
    @ApiParam({ name: 'id', example: 'cmrqx4r2r0000nk2dqpeyx8q7' })
    @ApiResponse({ status: 200, type: WebhookEventResponseDto })
    @ApiResponse({ status: 404, description: 'Evento não encontrado.' })
    async getById(@Param('id') id: string) {
        const event = await this.eventAuditService.getEventById(id);

        if (!event) {
            throw new NotFoundException('Event not found.');
        }

        return event;
    }
}
