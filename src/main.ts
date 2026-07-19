import './bootstrap-env';
import 'reflect-metadata';
import { AppModule } from './app.module';
import { bootstrapHttp } from './bootstrap-http';

bootstrapHttp(AppModule);
