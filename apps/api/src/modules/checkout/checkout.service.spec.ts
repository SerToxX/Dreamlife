import { BadRequestException } from '@nestjs/common';
import { CheckoutService } from './checkout.service';

const baseDto = () => ({
  items: [{ itemId: 1, cantidad: 2 }],
  metodoPago: 'EFECTIVO',
  nombreComprador: 'Juan Perez',
  correoComprador: 'juan@x.com',
  telefonoComprador: '999999999',
  tipoDocumento: 'DNI',
  numeroDocumento: '12345678',
  direccionEnvio: 'Av. Siempre Viva 123',
  distrito: 'Miraflores',
  provincia: 'Lima',
  departamento: 'Lima',
  zonaEnvioId: 1,
});

const itemFixture = (overrides: any = {}) => ({
  id: 1,
  producto: { nombre: 'Producto 1', precioBase: 100 },
  variante: null,
  stocks: [{ cantidad: 10 }],
  ofertaItems: [],
  ...overrides,
});

describe('CheckoutService', () => {
  let service: CheckoutService;
  let prisma: any;
  let gateway: any;
  let inventory: any;
  let mercadoPago: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      venta: { create: jest.fn(), updateMany: jest.fn(), findUniqueOrThrow: jest.fn() },
      ventaDetalle: { create: jest.fn(), delete: jest.fn() },
      pago: { create: jest.fn() },
      envio: { create: jest.fn() },
      cliente: { update: jest.fn() },
      cupon: { update: jest.fn() },
    };
    prisma = {
      zonaEnvio: { findUnique: jest.fn().mockResolvedValue({ id: 1, activo: true, precio: 10 }) },
      productoItem: { findMany: jest.fn().mockResolvedValue([itemFixture()]) },
      cupon: { findUnique: jest.fn() },
      venta: { findUnique: jest.fn() },
      $transaction: jest.fn((cb: any) => cb(tx)),
    };
    gateway = { emitSync: jest.fn(), emitClienteSync: jest.fn(), emitNewOrder: jest.fn() };
    inventory = { decrementForSale: jest.fn().mockResolvedValue([{ stockId: 1, cantidad: 2 }]) };
    mercadoPago = { crearPreferencia: jest.fn(), buscarPagoPorReferencia: jest.fn(), obtenerPago: jest.fn() };
    service = new CheckoutService(prisma, gateway, inventory, mercadoPago);
  });

  describe('process — validaciones', () => {
    it('rechaza pago con TARJETA (debe ir por /checkout/preferencia)', async () => {
      await expect(service.process({ ...baseDto(), metodoPago: 'TARJETA' } as any, 1)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza sin items', async () => {
      await expect(service.process({ ...baseDto(), items: [] } as any, 1)).rejects.toThrow(BadRequestException);
    });

    it('rechaza sin datos del comprador', async () => {
      const dto = baseDto();
      delete (dto as any).nombreComprador;
      await expect(service.process(dto as any, 1)).rejects.toThrow(BadRequestException);
    });

    it('rechaza tipo de documento inválido', async () => {
      await expect(service.process({ ...baseDto(), tipoDocumento: 'PASAPORTE-FALSO' } as any, 1)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza si la zona de envío no existe o está inactiva', async () => {
      prisma.zonaEnvio.findUnique.mockResolvedValue(null);
      await expect(service.process(baseDto() as any, 1)).rejects.toThrow(BadRequestException);
    });

    it('rechaza si algún item del pedido no existe en la BD', async () => {
      prisma.productoItem.findMany.mockResolvedValue([]);
      await expect(service.process(baseDto() as any, 1)).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el stock total es menor a la cantidad pedida', async () => {
      prisma.productoItem.findMany.mockResolvedValue([itemFixture({ stocks: [{ cantidad: 1 }] })]);
      await expect(service.process(baseDto() as any, 1)).rejects.toThrow(BadRequestException);
    });

    it('rechaza cupón inexistente o inactivo', async () => {
      prisma.cupon.findUnique.mockResolvedValue(null);
      await expect(service.process({ ...baseDto(), cuponCodigo: 'NOEXISTE' } as any, 1)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza cupón vencido', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ activo: true, fechaFin: new Date('2000-01-01'), descuento: 10 });
      await expect(service.process({ ...baseDto(), cuponCodigo: 'VIEJO' } as any, 1)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza cupón que ya alcanzó su límite de usos', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ activo: true, fechaFin: null, maxUsos: 5, usos: 5, descuento: 10, tipo: 'MONTO' });
      await expect(service.process({ ...baseDto(), cuponCodigo: 'AGOTADO' } as any, 1)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('normaliza el código del cupón a mayúsculas antes de buscarlo', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ activo: true, fechaFin: null, maxUsos: null, usos: 0, descuento: 10, tipo: 'MONTO' });
      tx.venta.create.mockResolvedValue({ id: 1, total: 190 });

      await service.process({ ...baseDto(), cuponCodigo: 'promo10' } as any, 1);

      expect(prisma.cupon.findUnique).toHaveBeenCalledWith({ where: { codigo: 'PROMO10' } });
    });
  });

  describe('process — cálculo de precios', () => {
    it('nunca confía en precioUnitario del body: usa precioBase + variante de la BD', async () => {
      prisma.productoItem.findMany.mockResolvedValue([
        itemFixture({ producto: { nombre: 'P', precioBase: 100 }, variante: { precioExtra: 20 } }),
      ]);
      tx.venta.create.mockResolvedValue({ id: 1, total: 250 });

      await service.process({ ...baseDto(), items: [{ itemId: 1, cantidad: 2, precioUnitario: 1 }] } as any, 1);

      // (100+20)*2 + envio(10) = 250, ignorando precioUnitario=1 del body
      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ total: 250 }) }),
      );
    });

    it('aplica el descuento por oferta vigente (porcentaje) sobre el precio base', async () => {
      const ahora = new Date();
      prisma.productoItem.findMany.mockResolvedValue([
        itemFixture({
          producto: { nombre: 'P', precioBase: 100 },
          ofertaItems: [
            {
              oferta: {
                activa: true,
                fechaInicio: new Date(ahora.getTime() - 1000),
                fechaFin: new Date(ahora.getTime() + 100000),
                tipoDescuento: 'PORCENTAJE',
                valor: 50,
              },
            },
          ],
        }),
      ]);
      tx.venta.create.mockResolvedValue({ id: 1, total: 110 });

      await service.process(baseDto() as any, 1);

      // 100 * 0.5 * 2 + envio(10) = 110
      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ total: 110 }) }),
      );
    });

    it('cupón tipo PORCENTAJE descuenta un % del subtotal, no un monto fijo', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ activo: true, fechaFin: null, maxUsos: null, usos: 0, descuento: 10, tipo: 'PORCENTAJE' });
      tx.venta.create.mockResolvedValue({ id: 1, total: 190 });

      await service.process({ ...baseDto(), cuponCodigo: 'PROMO10' } as any, 1);

      // subtotal 100*2=200, -10% (20) = 180, + envio(10) = 190 (no 200-10+10=200)
      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ total: 190, descuento: 20 }) }),
      );
    });

    it('cupón tipo MONTO descuenta el monto fijo tal cual', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ activo: true, fechaFin: null, maxUsos: null, usos: 0, descuento: 15, tipo: 'MONTO' });
      tx.venta.create.mockResolvedValue({ id: 1, total: 195 });

      await service.process({ ...baseDto(), cuponCodigo: 'MONTO15' } as any, 1);

      // subtotal 200 - 15 + envio(10) = 195
      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ total: 195, descuento: 15 }) }),
      );
    });

    it('el descuento del cupón nunca deja el subtotal negativo', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ activo: true, fechaFin: null, maxUsos: null, usos: 0, descuento: 9999, tipo: 'MONTO' });
      tx.venta.create.mockResolvedValue({ id: 1, total: 10 });

      await service.process({ ...baseDto(), cuponCodigo: 'MEGA' } as any, 1);

      // subtotal 200, descuento clampeado a 200 -> total = 0 + envio(10) = 10
      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ total: 10, descuento: 200 }) }),
      );
    });

    it('al confirmar la venta con un cupón válido, incrementa Cupon.usos y guarda cuponId en la venta', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ id: 7, activo: true, fechaFin: null, maxUsos: null, usos: 0, descuento: 10, tipo: 'MONTO' });
      tx.venta.create.mockResolvedValue({ id: 1, total: 200 });

      await service.process({ ...baseDto(), cuponCodigo: 'DESC10' } as any, 1);

      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ cuponId: 7 }) }),
      );
      expect(tx.cupon.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { usos: { increment: 1 } } });
    });

    it('sin cupón, no toca Cupon.usos ni guarda cuponId', async () => {
      tx.venta.create.mockResolvedValue({ id: 1, total: 210 });

      await service.process(baseDto() as any, 1);

      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ cuponId: null }) }),
      );
      expect(tx.cupon.update).not.toHaveBeenCalled();
    });

    it('ignora una oferta que ya venció', async () => {
      const ahora = new Date();
      prisma.productoItem.findMany.mockResolvedValue([
        itemFixture({
          producto: { nombre: 'P', precioBase: 100 },
          ofertaItems: [
            {
              oferta: {
                activa: true,
                fechaInicio: new Date(ahora.getTime() - 100000),
                fechaFin: new Date(ahora.getTime() - 1000),
                tipoDescuento: 'PORCENTAJE',
                valor: 50,
              },
            },
          ],
        }),
      ]);
      tx.venta.create.mockResolvedValue({ id: 1, total: 210 });

      await service.process(baseDto() as any, 1);

      // sin descuento: 100*2 + envio(10) = 210
      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ total: 210 }) }),
      );
    });
  });

  describe('process — flujo feliz', () => {
    it('crea venta CONFIRMADA, descuenta inventario, registra pago/envío y suma puntos', async () => {
      tx.venta.create.mockResolvedValue({ id: 42, total: 210 });

      const result = await service.process(baseDto() as any, 7);

      expect(tx.venta.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'CONFIRMADA', clienteId: 7 }) }));
      expect(inventory.decrementForSale).toHaveBeenCalled();
      expect(tx.pago.create).toHaveBeenCalled();
      expect(tx.envio.create).toHaveBeenCalled();
      expect(tx.cliente.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 7 }, data: { puntos: { increment: 210 } } }),
      );
      expect(gateway.emitNewOrder).toHaveBeenCalled();
      expect(result).toEqual(expect.objectContaining({ id: 42, ventaId: 42 }));
    });
  });

  describe('crearPreferencia', () => {
    it('crea la venta en estado PENDIENTE sin descontar stock y pide la preferencia a Mercado Pago', async () => {
      tx.venta.create.mockResolvedValue({ id: 5, total: 210 });
      mercadoPago.crearPreferencia.mockResolvedValue({ init_point: 'https://mp/init' });

      const result = await service.crearPreferencia(baseDto() as any, 3);

      expect(tx.venta.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'PENDIENTE' }) }));
      expect(inventory.decrementForSale).not.toHaveBeenCalled();
      expect(mercadoPago.crearPreferencia).toHaveBeenCalledWith(210, '5');
      expect(result).toEqual({ ventaId: 5, init_point: 'https://mp/init' });
    });

    it('guarda cuponId en la venta pendiente (para incrementar Cupon.usos recién si el pago se confirma)', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ id: 7, activo: true, fechaFin: null, maxUsos: null, usos: 0, descuento: 10, tipo: 'MONTO' });
      tx.venta.create.mockResolvedValue({ id: 5, total: 200 });
      mercadoPago.crearPreferencia.mockResolvedValue({ init_point: 'https://mp/init' });

      await service.crearPreferencia({ ...baseDto(), cuponCodigo: 'DESC10' } as any, 3);

      expect(tx.venta.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cuponId: 7 }) }));
      expect(tx.cupon.update).not.toHaveBeenCalled(); // todavía no se confirma el pago
    });
  });

  describe('confirmarPorPago (webhook)', () => {
    it('ignora pagos que no están aprobados', async () => {
      mercadoPago.obtenerPago.mockResolvedValue({ status: 'rejected', external_reference: '1' });
      await service.confirmarPorPago('pay-1');
      expect(prisma.venta.findUnique).not.toHaveBeenCalled();
    });

    it('ignora si el external_reference no es un número válido', async () => {
      mercadoPago.obtenerPago.mockResolvedValue({ status: 'approved', external_reference: 'no-numero' });
      await service.confirmarPorPago('pay-1');
      expect(prisma.venta.findUnique).not.toHaveBeenCalled();
    });

    it('no confirma si el monto pagado no coincide con el total de la venta', async () => {
      mercadoPago.obtenerPago.mockResolvedValue({ status: 'approved', external_reference: '9', transaction_amount: 999 });
      prisma.venta.findUnique.mockResolvedValue({ id: 9, estado: 'PENDIENTE', total: 210, detalles: [] });

      await service.confirmarPorPago('pay-1');

      expect(tx.venta.updateMany).not.toHaveBeenCalled();
    });

    it('confirma la venta, descuenta stock y emite eventos cuando el pago aprobado coincide en monto', async () => {
      mercadoPago.obtenerPago.mockResolvedValue({ id: 'mp-1', status: 'approved', external_reference: '9', transaction_amount: 210 });
      prisma.venta.findUnique.mockResolvedValue({
        id: 9,
        estado: 'PENDIENTE',
        total: 210,
        clienteId: 3,
        detalles: [{ id: 100, itemId: 1, cantidad: 2, precioBase: 100, precioVendido: 100 }],
      });
      tx.venta.updateMany.mockResolvedValue({ count: 1 });
      tx.venta.findUniqueOrThrow.mockResolvedValue({ id: 9, estado: 'CONFIRMADA', total: 210, clienteId: 3 });

      await service.confirmarPorPago('pay-1');

      expect(inventory.decrementForSale).toHaveBeenCalled();
      expect(tx.pago.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ metodo: 'TARJETA' }) }));
      expect(gateway.emitNewOrder).toHaveBeenCalled();
    });

    it('no vuelve a confirmar (lock optimista) si otra llamada concurrente ya la confirmó', async () => {
      mercadoPago.obtenerPago.mockResolvedValue({ id: 'mp-1', status: 'approved', external_reference: '9', transaction_amount: 210 });
      prisma.venta.findUnique.mockResolvedValue({ id: 9, estado: 'PENDIENTE', total: 210, clienteId: 3, detalles: [] });
      tx.venta.updateMany.mockResolvedValue({ count: 0 });

      await service.confirmarPorPago('pay-1');

      expect(gateway.emitNewOrder).not.toHaveBeenCalled();
    });

    it('si la venta pendiente tenía un cupón (cuponId), incrementa Cupon.usos recién al confirmarse el pago', async () => {
      mercadoPago.obtenerPago.mockResolvedValue({ id: 'mp-1', status: 'approved', external_reference: '9', transaction_amount: 210 });
      prisma.venta.findUnique.mockResolvedValue({
        id: 9, estado: 'PENDIENTE', total: 210, clienteId: 3, cuponId: 7, detalles: [],
      });
      tx.venta.updateMany.mockResolvedValue({ count: 1 });
      tx.venta.findUniqueOrThrow.mockResolvedValue({ id: 9, estado: 'CONFIRMADA', total: 210, clienteId: 3, cuponId: 7 });

      await service.confirmarPorPago('pay-1');

      expect(tx.cupon.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { usos: { increment: 1 } } });
    });

    it('si la venta pendiente no tenía cupón, no toca Cupon.usos al confirmar', async () => {
      mercadoPago.obtenerPago.mockResolvedValue({ id: 'mp-1', status: 'approved', external_reference: '9', transaction_amount: 210 });
      prisma.venta.findUnique.mockResolvedValue({
        id: 9, estado: 'PENDIENTE', total: 210, clienteId: 3, cuponId: null, detalles: [],
      });
      tx.venta.updateMany.mockResolvedValue({ count: 1 });
      tx.venta.findUniqueOrThrow.mockResolvedValue({ id: 9, estado: 'CONFIRMADA', total: 210, clienteId: 3, cuponId: null });

      await service.confirmarPorPago('pay-1');

      expect(tx.cupon.update).not.toHaveBeenCalled();
    });
  });
});
