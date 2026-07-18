import { Module } from '@nestjs/common';
import { EgressService } from './egress.service';

@Module({
    providers: [EgressService],
    exports: [EgressService],
})
export class EgressModule { }
