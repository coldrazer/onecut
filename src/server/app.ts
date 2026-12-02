import { Hono } from 'hono';
import { api } from './routes/api';
import { menu, scheduler, triggers } from './routes/internal';
import { mod } from './routes/mod';

export const app = new Hono();
const internal = new Hono();

internal.route('/menu', menu);
internal.route('/triggers', triggers);
internal.route('/scheduler', scheduler);

app.route('/api/mod', mod);
app.route('/api', api);
app.route('/internal', internal);
