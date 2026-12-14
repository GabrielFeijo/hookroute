import './bootstrap-env';
import './observability/bootstrap-otel-api';
import 'reflect-metadata';
import { AppModule } from './app.module';
import { bootstrapHttp } from './bootstrap-http';

void bootstrapHttp(AppModule);
