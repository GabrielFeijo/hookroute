import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { ObservabilityService } from './observability.service';

@ApiTags('observability')
@Controller()
export class ObservabilityController {
    constructor(private readonly observabilityService: ObservabilityService) {}

    @Get('health')
    @ApiOperation({ summary: 'Verifica saúde básica de banco e filas' })
    @ApiResponse({ status: 200, description: 'Estado atual dos componentes críticos.' })
    async health() {
        return this.observabilityService.health();
    }

    @Get('metrics')
    @ApiOperation({ summary: 'Retorna métricas básicas de filas e eventos' })
    @ApiResponse({ status: 200, description: 'Métricas operacionais em JSON.' })
    async metrics() {
        return this.observabilityService.metrics();
    }
}
