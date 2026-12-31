// Prueba de REGRESIÓN: reproduce un bug ya corregido para que no vuelva a
// colarse sin que la suite lo note. Historial del bug (ver el comentario en
// app.module.ts, sección providers): antes de agregar el guard global
// fail-safe (ThrottlerGuard → JwtAuthGuard → RolesGuard aplicados a TODO
// endpoint salvo @Public()), se encontraron 2 controllers donde alguien
// olvidó poner el guard manualmente: checkout y pedidos personalizados.
// Quedaron abiertos: cualquiera podía comprar o pedir un diseño personalizado
// sin iniciar sesión. El guard global lo corrigió a nivel de toda la app,
// pero cada uno de estos endpoints TAMBIÉN tiene su propio @UseGuards local
// (defensa en profundidad) — este test fija ambas capas con casos concretos,
// no una afirmación general sobre "el guard global funciona" (eso ya lo
// cubre integration-spec).
import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { buildTestApp, signToken } from './utils/build-test-app';

describe('[Regresión] Checkout y pedidos personalizados ya no aceptan compras/pedidos anónimos', () => {
  let app: INestApplication;
  let jwt: JwtService;

  beforeAll(async () => {
    ({ app, jwt } = await buildTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('POST /api/v1/checkout sin token devuelve 401, nunca procesa una compra anónima', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/checkout').send({ items: [] });
    expect(res.status).toBe(401);
  });

  it('POST /api/v1/checkout/preferencia (pago con tarjeta) sin token devuelve 401', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/checkout/preferencia').send({});
    expect(res.status).toBe(401);
  });

  it('GET /api/v1/checkout/confirmar/:id sin token devuelve 401', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/checkout/confirmar/1');
    expect(res.status).toBe(401);
  });

  it('POST /api/v1/custom-orders/batch (solicitar diseño personalizado) sin token devuelve 401', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/custom-orders/batch').send({ items: [] });
    expect(res.status).toBe(401);
  });

  it('POST /api/v1/custom-orders/group/:grupoId/pay sin token devuelve 401', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/custom-orders/group/abc/pay').send({});
    expect(res.status).toBe(401);
  });

  it('con token de cliente válido, checkout ya no es 401 (el guard lo deja pasar al controller)', async () => {
    const token = signToken(jwt, { sub: 5, correo: 'cliente@x.com', rol: 'customer', type: 'cliente' });
    const res = await request(app.getHttpServer())
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send({ items: [] });
    expect(res.status).not.toBe(401);
  });

  it('con token de cliente válido, custom-orders/batch ya no es 401', async () => {
    const token = signToken(jwt, { sub: 5, correo: 'cliente@x.com', rol: 'customer', type: 'cliente' });
    const res = await request(app.getHttpServer())
      .post('/api/v1/custom-orders/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({ items: [{ descripcion: 'Taza' }] });
    expect(res.status).not.toBe(401);
  });
});
