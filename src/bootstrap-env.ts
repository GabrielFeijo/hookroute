import 'dotenv/config';
import { validateEnvironment } from './config/environment';

validateEnvironment(process.env);
