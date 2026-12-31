import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PosService } from './pos.service';

describe('PosService', () => {
  let service: PosService;
  let prisma: any;
  let gateway: any;
  let inventory: any;
  let tx: any;

  beforeEach(() => {
    tx = { venta: { create: jest.fn() }, ventaDetalle: { create: jest.fn() }, pago: { create: jest.fn() } };
    prisma = {
      caja: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), findMany: jest.fn() },
      stock: { findFirst: jest.fn() },
      productoItem: { findUnique: jest.fn() },
      $transaction: jest.fn((cb: any) => cb(tx)),
    };
    gateway = { emitSync: jest.fn() };
    inventory = { decrementForSale: jest.fn().mockResolvedValue([{ stockId: 1, cantidad: 1 }]) };
    service = new PosService(prisma, gateway, inventory);
  });

  describe('openCaja', () => {
    it('rechaza sin ubicación', async () => {
      await expect(service.openCaja(1, 0 as any, 100)).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el usuario ya tiene una caja abierta', async () => {
      prisma.caja.findFirst.mockResolvedValue({ id: 1, estado: 'ABIERTA' });
      await expect(service.openCaja(1, 2, 100)).rejects.toThrow(BadRequestException);
    });

    it('usa 0 como monto inicial si no se especifica', async () => {
      prisma.caja.findFirst.mockResolvedValue(null);
      prisma.caja.create.mockResolvedValue({ id: 1 });
      await service.openCaja(1, 2, undefined as any);
      expect(prisma.caja.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ montoInicial: 0 }) }),
      );
    });
  });

  describe('closeCaja', () => {
    it('lanza NotFoundException si la caja no existe', async () => {
      prisma.caja.findUnique.mockResolvedValue(null);
      await expect(service.closeCaja(1, 100)).rejects.toThrow(NotFoundException);
    });

    it('rechaza si la caja ya está cerrada', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'CERRADA' });
      await expect(service.closeCaja(1, 100)).rejects.toThrow(BadRequestException);
    });
  });

  describe('sale', () => {
    const baseDto = () => ({
      cajaId: 1,
      items: [{ itemId: 10, cantidad: 2, precio: 50 }],
      pagos: [{ metodo: 'EFECTIVO', monto: 100 }],
      usuarioId: 7,
    });

    it('rechaza sin cajaId (no se abrió caja)', async () => {
      await expect(service.sale({ ...baseDto(), cajaId: undefined as any })).rejects.toThrow(BadRequestException);
    });

    it('rechaza sin items', async () => {
      await expect(service.sale({ ...baseDto(), items: [] })).rejects.toThrow(BadRequestException);
    });

    it('lanza NotFoundException si la caja no existe', async () => {
      prisma.caja.findUnique.mockResolvedValue(null);
      await expect(service.sale(baseDto())).rejects.toThrow(NotFoundException);
    });

    it('rechaza si la caja no está ABIERTA', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'CERRADA', usuarioId: 7 });
      await expect(service.sale(baseDto())).rejects.toThrow(BadRequestException);
    });

    it('rechaza si la caja le pertenece a otro usuario', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'ABIERTA', usuarioId: 999, ubicacionId: 1 });
      await expect(service.sale(baseDto())).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el stock disponible en la ubicación de la caja no alcanza', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'ABIERTA', usuarioId: 7, ubicacionId: 1 });
      prisma.stock.findFirst.mockResolvedValue({ cantidad: 1, reservado: 0 });
      prisma.productoItem.findUnique.mockResolvedValue({ producto: { nombre: 'Taza' } });
      await expect(service.sale(baseDto())).rejects.toThrow(BadRequestException);
    });

    it('descuenta solo de la ubicación de la caja (venta presencial), nunca de otra tienda', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'ABIERTA', usuarioId: 7, ubicacionId: 3 });
      prisma.stock.findFirst.mockResolvedValue({ cantidad: 10, reservado: 0 });
      tx.venta.create.mockResolvedValue({ id: 1 });

      await service.sale(baseDto());

      expect(inventory.decrementForSale).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ ubicacionId: 3 }),
      );
    });

    it('calcula el total restando el descuento', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'ABIERTA', usuarioId: 7, ubicacionId: 1 });
      prisma.stock.findFirst.mockResolvedValue({ cantidad: 10, reservado: 0 });
      tx.venta.create.mockResolvedValue({ id: 1 });

      // 2*50 - 20 = 80 — los pagos deben coincidir con el total ya descontado
      await service.sale({ ...baseDto(), descuento: 20, pagos: [{ metodo: 'EFECTIVO', monto: 80 }] });

      expect(tx.venta.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ total: 80 }) }),
      );
    });

    it('rechaza si la suma de los pagos no coincide con el total', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'ABIERTA', usuarioId: 7, ubicacionId: 1 });
      prisma.stock.findFirst.mockResolvedValue({ cantidad: 10, reservado: 0 });

      await expect(
        service.sale({ ...baseDto(), pagos: [{ metodo: 'EFECTIVO', monto: 50 }] }),
      ).rejects.toThrow(BadRequestException);
      expect(tx.venta.create).not.toHaveBeenCalled();
    });

    it('rechaza una venta sin pagos', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'ABIERTA', usuarioId: 7, ubicacionId: 1 });
      prisma.stock.findFirst.mockResolvedValue({ cantidad: 10, reservado: 0 });

      await expect(service.sale({ ...baseDto(), pagos: [] })).rejects.toThrow(BadRequestException);
      expect(tx.venta.create).not.toHaveBeenCalled();
    });

    it('registra todos los métodos de pago de la venta', async () => {
      prisma.caja.findUnique.mockResolvedValue({ id: 1, estado: 'ABIERTA', usuarioId: 7, ubicacionId: 1 });
      prisma.stock.findFirst.mockResolvedValue({ cantidad: 10, reservado: 0 });
      tx.venta.create.mockResolvedValue({ id: 1 });

      await service.sale({ ...baseDto(), pagos: [{ metodo: 'EFECTIVO', monto: 50 }, { metodo: 'YAPE', monto: 50 }] });

      expect(tx.pago.create).toHaveBeenCalledTimes(2);
    });
  });

  describe('getCajas', () => {
    it('calcula totalVendido, esperado y diferencia (solo si está CERRADA)', async () => {
      prisma.caja.findMany.mockResolvedValue([
        { id: 1, estado: 'CERRADA', montoInicial: 100, montoFinal: 250, ventas: [{ total: 100 }, { total: 50 }] },
        { id: 2, estado: 'ABIERTA', montoInicial: 50, montoFinal: null, ventas: [{ total: 30 }] },
      ]);

      const result = await service.getCajas();

      expect(result[0]).toMatchObject({ totalVendido: 150, esperado: 250, diferencia: 0, cantidadVentas: 2 });
      expect(result[1]).toMatchObject({ totalVendido: 30, esperado: 80, diferencia: null, cantidadVentas: 1 });
    });
  });
});
