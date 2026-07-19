import './bootstrap-env';
import 'reflect-metadata';
import { ApiAppModule } from './api-app.module';
import { bootstrapHttp } from './bootstrap-http';

bootstrapHttp(ApiAppModule);
