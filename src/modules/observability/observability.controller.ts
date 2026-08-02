import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminApiKeyGuard } from '../../common/security/admin-api-key.guard';
import { ObservabilityService } from './observability.service';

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
    @UseGuards(AdminApiKeyGuard)
    @ApiSecurity('admin-api-key')
    @ApiOperation({ summary: 'Retorna métricas básicas de filas e eventos' })
    @ApiResponse({ status: 200, description: 'Métricas operacionais em JSON.' })
    @ApiResponse({ status: 401, description: 'Chave administrativa ausente ou inválida.' })
    async metrics() {
        return this.observabilityService.metrics();
    }
}
