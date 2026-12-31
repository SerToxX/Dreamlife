// Prueba de INTEGRACIÓN: valida el ValidationPipe global tal como se
// configura en main.ts (whitelist + forbidNonWhitelisted + transform),
// usando /auth/register (pública, DTO simple) como ruta de prueba. Esto no
// se puede probar en un unitario de servicio porque la validación corre en
// la capa de Nest ANTES de que el controller/servicio reciba el body.
import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { buildTestApp, createPrismaMock } from './utils/build-test-app';

describe('[Integración] ValidationPipe global (whitelist + forbidNonWhitelisted + transform)', () => {
  let app: INestApplication;
  let prisma: ReturnType<typeof createPrismaMock>;

  beforeAll(async () => {
    ({ app, prisma } = await buildTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  const payloadValido = () => ({ nombre: 'Juan', correo: 'juan@x.com', contrasena: 'Test1234!' });

  it('rechaza con 400 si falta un campo obligatorio (correo)', async () => {
    const { correo, ...sinCorreo } = payloadValido();
    const res = await request(app.getHttpServer()).post('/api/v1/auth/register').send(sinCorreo);
    expect(res.status).toBe(400);
    expect(res.body.message).toEqual(expect.arrayContaining([expect.stringContaining('correo')]));
  });

  it('rechaza con 400 si el correo no tiene formato de email', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...payloadValido(), correo: 'no-es-un-correo' });
    expect(res.status).toBe(400);
  });

  it('rechaza con 400 si la contraseña es más corta que el mínimo (6)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...payloadValido(), contrasena: '123' });
    expect(res.status).toBe(400);
  });

  it('rechaza con 400 (forbidNonWhitelisted) si llega un campo que el DTO no declara', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...payloadValido(), esAdmin: true });
    expect(res.status).toBe(400);
    expect(res.body.message).toEqual(expect.arrayContaining([expect.stringContaining('esAdmin')]));
  });

  it('con un payload válido, pasa la validación y llega al servicio (ya no es 400)', async () => {
    prisma.cliente.findUnique.mockResolvedValue(null);
    prisma.cliente.create.mockResolvedValue({ id: 1, nombre: 'Juan', correo: 'juan@x.com' });
    prisma.twoFactorChallenge.create.mockResolvedValue({ id: 'chal-1' });

    const res = await request(app.getHttpServer()).post('/api/v1/auth/register').send(payloadValido());

    expect(res.status).not.toBe(400);
    expect(res.status).toBe(201);
    expect(res.body).not.toHaveProperty('contrasena');
    expect(res.body.verifyChallengeId).toBe('chal-1');
  });

  it('devuelve 409 (no 500) cuando el correo ya está registrado', async () => {
    prisma.cliente.findUnique.mockResolvedValue({ id: 1, correo: 'juan@x.com' });
    const res = await request(app.getHttpServer()).post('/api/v1/auth/register').send(payloadValido());
    expect(res.status).toBe(409);
  });

  it('transform: ParseIntPipe convierte el :id de la URL a número (o rechaza con 400 si no es numérico)', async () => {
    const resNoNumerico = await request(app.getHttpServer()).get('/api/v1/products/no-es-un-id');
    expect(resNoNumerico.status).toBe(400);
  });

  it('GET /products/:id con id numérico pero inexistente devuelve 404, no 500', async () => {
    prisma.producto.findUnique.mockResolvedValue(null);
    const res = await request(app.getHttpServer()).get('/api/v1/products/999999');
    expect(res.status).toBe(404);
  });
});
