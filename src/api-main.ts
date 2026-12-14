import './bootstrap-env';
import './observability/bootstrap-otel-api';
import 'reflect-metadata';
import { ApiAppModule } from './api-app.module';
import { bootstrapHttp } from './bootstrap-http';

void bootstrapHttp(ApiAppModule);
