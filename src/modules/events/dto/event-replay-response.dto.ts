import { ApiProperty } from '@nestjs/swagger';

export class EventReplayResponseDto {
    @ApiProperty({ example: true })
    replayed!: true;

    @ApiProperty({ example: 'cmrqx4r2r0000nk2dqpeyx8q7' })
    eventId!: string;

    @ApiProperty({ example: '42', required: false })
    jobId?: string;

    @ApiProperty({ example: 'webhook-event' })
    jobName!: string;

    @ApiProperty({ example: 202 })
    statusCode!: number;

    @ApiProperty({ example: 'Event replay queued for downstream processing.' })
    message!: string;
}
