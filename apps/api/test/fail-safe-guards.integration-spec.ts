// Prueba de INTEGRACIÓN: levanta la AppModule real (con sus 3 APP_GUARD
// globales — Throttler, JwtAuthGuard, RolesGuard — y los controllers/guards
// propios de cada ruta) y la golpea por HTTP de verdad con supertest. Lo que
// se valida acá es la combinación de piezas (routing + guard + decorator),
// no la lógica de un servicio aislado (eso ya lo cubren los *.spec.ts
// unitarios).
import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { buildTestApp, signToken } from './utils/build-test-app';

describe('[Integración] Guards globales fail-safe (Throttler + JwtAuth + Roles)', () => {
  let app: INestApplication;
  let jwt: JwtService;

  beforeAll(async () => {
    ({ app, jwt } = await buildTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  describe('Rutas públicas (@Public) no requieren token', () => {
    it('GET /api/v1/products responde sin Authorization header', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/products');
      expect(res.status).not.toBe(401);
    });

    it('GET /api/v1/products/price-range responde sin token', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/products/price-range');
      expect(res.status).not.toBe(401);
    });
  });

  describe('Rutas protegidas por defecto (fail-safe): sin @Public(), el guard global exige token', () => {
    it('GET /api/v1/orders/1 sin Authorization devuelve 401', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/orders/1');
      expect(res.status).toBe(401);
    });

    it('un token con firma inválida (forjado) también devuelve 401, no 500', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/orders/1')
        .set('Authorization', 'Bearer esto-no-es-un-jwt-valido');
      expect(res.status).toBe(401);
    });

    it('un token válido pero vencido devuelve 401', async () => {
      const tokenVencido = jwt.sign({ sub: 1, correo: 'x@x.com', rol: 'ADMIN', type: 'usuario' }, { expiresIn: '-1s' });
      const res = await request(app.getHttpServer())
        .get('/api/v1/orders/1')
        .set('Authorization', `Bearer ${tokenVencido}`);
      expect(res.status).toBe(401);
    });

    it('con un token válido, deja de ser 401 (puede fallar después en el servicio, pero ya pasó el guard)', async () => {
      const token = signToken(jwt, { sub: 1, correo: 'admin@x.com', rol: 'ADMIN', type: 'usuario' });
      const res = await request(app.getHttpServer())
        .get('/api/v1/orders/1')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).not.toBe(401);
    });
  });

  describe('RolesGuard: /users exige rol admin (ni siquiera worker)', () => {
    it('un token tipo cliente recibe 403 (no 401: sí está autenticado, pero no autorizado)', async () => {
      const token = signToken(jwt, { sub: 1, correo: 'cliente@x.com', rol: 'customer', type: 'cliente' });
      const res = await request(app.getHttpServer())
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(403);
    });

    it('un token de staff con rol "worker" también recibe 403 (/users es admin-only, worker no alcanza)', async () => {
      const token = signToken(jwt, { sub: 2, correo: 'worker@x.com', rol: 'worker', type: 'usuario' });
      const res = await request(app.getHttpServer())
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(403);
    });

    it('un token con rol "admin" pasa el RolesGuard (deja de ser 401/403)', async () => {
      const token = signToken(jwt, { sub: 3, correo: 'admin@x.com', rol: 'admin', type: 'usuario' });
      const res = await request(app.getHttpServer())
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    });
  });

  describe('RolesGuard: /custom-orders acepta tanto admin como worker', () => {
    it('un token "worker" SÍ puede listar (a diferencia de /users)', async () => {
      const token = signToken(jwt, { sub: 2, correo: 'worker@x.com', rol: 'worker', type: 'usuario' });
      const res = await request(app.getHttpServer())
        .get('/api/v1/custom-orders')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).not.toBe(403);
    });

    it('un cliente normal no puede listar todas las solicitudes (403)', async () => {
      const token = signToken(jwt, { sub: 5, correo: 'cliente@x.com', rol: 'customer', type: 'cliente' });
      const res = await request(app.getHttpServer())
        .get('/api/v1/custom-orders')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(403);
    });
  });

  describe('Ruta inexistente', () => {
    it('devuelve 404 con el formato de error consistente del AllExceptionsFilter', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/esto-no-existe');
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ statusCode: 404, path: '/api/v1/esto-no-existe' });
      expect(res.body).toHaveProperty('timestamp');
    });
  });
});
