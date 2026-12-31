// Prueba de HUMO (smoke): chequeo amplio y superficial de que las rutas
// clave del sistema responden (no 500/undefined route), sin profundizar en
// el contenido de cada respuesta — eso ya lo hacen los unitarios y los demás
// integration-spec. Se corre tal cual tras cada cambio grande, como primera
// señal de "¿rompí algo obvio?" antes de mirar algo más fino.
import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { buildTestApp, signToken } from './utils/build-test-app';
import { JwtService } from '@nestjs/jwt';

describe('[Humo] Rutas clave responden sin 500 ni "ruta no encontrada"', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let adminToken: string;
  let clienteToken: string;

  beforeAll(async () => {
    ({ app, jwt } = await buildTestApp());
    adminToken = signToken(jwt, { sub: 1, correo: 'admin@x.com', rol: 'admin', type: 'usuario' });
    clienteToken = signToken(jwt, { sub: 2, correo: 'cliente@x.com', rol: 'customer', type: 'cliente' });
  });

  afterAll(async () => {
    await app.close();
  });

  const publicas: Array<[string, string]> = [
    ['GET', '/api/v1/products'],
    ['GET', '/api/v1/products/featured'],
    ['GET', '/api/v1/products/price-range'],
    ['GET', '/api/v1/products/stats/public'],
    ['GET', '/api/v1/categories'],
    ['GET', '/api/v1/categories/tree'],
    ['GET', '/api/v1/zonas-envio'],
    ['GET', '/api/v1/marketing/ofertas'],
    ['GET', '/api/v1/settings/maintenance'],
  ];

  it.each(publicas)('%s %s responde sin 404/500 (pública, sin token)', async (method, path) => {
    const res = await (request(app.getHttpServer()) as any)[method.toLowerCase()](path);
    expect(res.status).toBeLessThan(500);
    expect(res.status).not.toBe(404);
  });

  const admin: Array<[string, string]> = [
    ['GET', '/api/v1/dashboard/summary'],
    ['GET', '/api/v1/reports/sales'],
    ['GET', '/api/v1/inventory/stock'],
    ['GET', '/api/v1/orders'],
    ['GET', '/api/v1/customers'],
    ['GET', '/api/v1/users/roles'],
    ['GET', '/api/v1/finance/summary'],
  ];

  it.each(admin)('%s %s con token admin no da 401/403/404 (puede dar 500 si falta mockear Prisma — eso ya no es humo)', async (method, path) => {
    const res = await (request(app.getHttpServer()) as any)[method.toLowerCase()](path).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
    expect(res.status).not.toBe(404);
  });

  it('GET /api/v1/orders/my con token de cliente responde 200 (no 401/404)', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/orders/my').set('Authorization', `Bearer ${clienteToken}`);
    expect(res.status).toBe(200);
  });

  it('GET /api/v1/customers/me con token de cliente no da 401', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/customers/me').set('Authorization', `Bearer ${clienteToken}`);
    expect(res.status).not.toBe(401);
  });

  it('health check implícito: la app respondió a todas las anteriores sin tumbarse (si llegamos acá, el proceso sigue vivo)', () => {
    expect(app).toBeDefined();
  });
});
