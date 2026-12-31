import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { NotificationsGateway } from '../../src/modules/notifications/notifications.gateway';
import { MercadoPagoService } from '../../src/modules/payments/mercadopago.service';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';

// Valor por defecto según el nombre del método de Prisma, para que un
// endpoint que NINGÚN test configuró explícitamente no truene con un 500 por
// hacer `.map()`/`.reduce()` sobre `undefined` — Prisma nunca devuelve
// undefined en estos métodos (sí null/[]/{count:0}), así que el mock
// replica esa garantía por defecto. Cada test puede igual sobreescribirlo
// con `.mockResolvedValue(...)` cuando el caso lo necesita.
function defaultFor(methodName: string): unknown {
  if (/^(findMany|groupBy)$/.test(methodName)) return [];
  if (/^(findUnique|findFirst|findUniqueOrThrow|findFirstOrThrow)$/.test(methodName)) return null;
  if (methodName === 'count') return 0;
  if (methodName === 'aggregate') return { _sum: {}, _count: 0, _avg: {}, _min: {}, _max: {} };
  if (/^(createMany|updateMany|deleteMany)$/.test(methodName)) return { count: 0 };
  if (/^(create|update|upsert|delete)$/.test(methodName)) return {};
  return undefined;
}

// Auto-mock profundo de Prisma: `prisma.cualquierModelo.cualquierMetodo(...)`
// siempre devuelve un jest.fn() nuevo, con un valor por defecto "seguro" según
// el método (ver `defaultFor`), así no hay que declarar a mano cada modelo
// que toca cada módulo de AppModule solo para que la app arranque. Cada test
// configura con `.mockResolvedValue(...)` lo puntual que ese caso necesita.
export function createPrismaMock(): any {
  const methodCache = new Map<string, Map<string, jest.Mock>>();
  return new Proxy(
    {},
    {
      get(_target, modelName: string) {
        if (!methodCache.has(modelName)) methodCache.set(modelName, new Map());
        const methods = methodCache.get(modelName)!;
        return new Proxy(
          {},
          {
            get(_t2, methodName: string) {
              if (methodName === 'then') return undefined; // no confundir con una Promise
              if (!methods.has(methodName)) {
                methods.set(methodName, jest.fn().mockResolvedValue(defaultFor(methodName)));
              }
              return methods.get(methodName);
            },
          },
        );
      },
    },
  );
}

function mockGateway() {
  return {
    emitSync: jest.fn(),
    emitPublicSync: jest.fn(),
    emitClienteSync: jest.fn(),
    emitNewOrder: jest.fn(),
    emitStockAlert: jest.fn(),
    emitOrderStatus: jest.fn(),
  };
}

function mockMercadoPago() {
  // Sin método onModuleInit (a propósito): la implementación real exige
  // MP_ACCESS_TOKEN ahí y tumbaría el arranque de la app en los tests.
  return {
    crearPreferencia: jest.fn().mockResolvedValue({ init_point: 'https://mp.test/init' }),
    obtenerPago: jest.fn(),
    buscarPagoPorReferencia: jest.fn(),
  };
}

export interface TestApp {
  app: INestApplication;
  prisma: ReturnType<typeof createPrismaMock>;
  jwt: JwtService;
}

// Levanta la AppModule REAL (mismos guards/pipes/filtros/controllers que en
// producción) con solo las dependencias de I/O externo reemplazadas por
// mocks: Prisma (sin BD real), el Gateway de WebSockets (no hay servidor de
// sockets corriendo en un test) y Mercado Pago (sin credenciales reales).
export async function buildTestApp(prismaOverride?: any): Promise<TestApp> {
  const prisma = prismaOverride ?? createPrismaMock();

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(PrismaService)
    .useValue(prisma)
    .overrideProvider(NotificationsGateway)
    .useValue(mockGateway())
    .overrideProvider(MercadoPagoService)
    .useValue(mockMercadoPago())
    .compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.setGlobalPrefix('api/v1');
  await app.init();

  const jwt = moduleRef.get(JwtService);

  return { app, prisma, jwt };
}

// Firma un JWT válido con el mismo secreto que usa la app bajo prueba, sin
// pasar por el endpoint de login (ni por Prisma) — para probar rutas
// protegidas controlando exactamente qué "usuario" llega al guard/controller.
// Funciona porque JwtStrategy solo valida la firma/expiración del token y
// confía en el payload (sub/correo/rol/type), no vuelve a consultar la BD.
export function signToken(jwt: JwtService, payload: { sub: number; correo: string; rol?: string; type: 'usuario' | 'cliente' }) {
  return jwt.sign(payload);
}
