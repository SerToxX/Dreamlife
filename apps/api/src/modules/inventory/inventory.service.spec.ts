import { BadRequestException } from '@nestjs/common';
import { InventoryService } from './inventory.service';

describe('InventoryService', () => {
  let service: InventoryService;
  let prisma: any;
  let gateway: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      stock: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn(),
      },
      ajusteStock: { create: jest.fn() },
      movimientoStock: { create: jest.fn() },
    };
    prisma = {
      stock: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        upsert: jest.fn(),
        count: jest.fn(),
      },
      ajusteStock: { create: jest.fn(), findMany: jest.fn() },
      movimientoStock: { create: jest.fn(), findMany: jest.fn() },
      ubicacion: { findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
      productoItem: { findMany: jest.fn() },
      $transaction: jest.fn((arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(tx))),
    };
    gateway = { emitSync: jest.fn() };
    service = new InventoryService(prisma, gateway);
  });

  describe('decrementForSale', () => {
    it('prioriza la ubicación online aunque tenga menos stock que las demás', async () => {
      tx.stock.findMany.mockResolvedValue([
        { id: 1, cantidad: 5, ubicacionId: 1, ubicacion: { tipo: 'tienda' } },
        { id: 2, cantidad: 3, ubicacionId: 2, ubicacion: { tipo: 'online' } },
      ]);

      const splits = await service.decrementForSale(tx, { itemId: 10, cantidad: 2, ventaId: 1 });

      expect(splits).toEqual([{ stockId: 2, ubicacionId: 2, cantidad: 2 }]);
      expect(tx.stock.updateMany).toHaveBeenCalledWith({
        where: { id: 2, cantidad: { gte: 2 } },
        data: { cantidad: { decrement: 2 } },
      });
    });

    it('entre ubicaciones del mismo tipo, prioriza la que tiene más stock', async () => {
      tx.stock.findMany.mockResolvedValue([
        { id: 1, cantidad: 2, ubicacionId: 1, ubicacion: { tipo: 'tienda' } },
        { id: 2, cantidad: 8, ubicacionId: 2, ubicacion: { tipo: 'tienda' } },
      ]);

      const splits = await service.decrementForSale(tx, { itemId: 10, cantidad: 3, ventaId: 1 });

      expect(splits).toEqual([{ stockId: 2, ubicacionId: 2, cantidad: 3 }]);
    });

    it('reparte entre varias ubicaciones cuando ninguna alcanza sola', async () => {
      tx.stock.findMany.mockResolvedValue([
        { id: 1, cantidad: 2, ubicacionId: 1, ubicacion: { tipo: 'online' } },
        { id: 2, cantidad: 5, ubicacionId: 2, ubicacion: { tipo: 'tienda' } },
      ]);

      const splits = await service.decrementForSale(tx, { itemId: 10, cantidad: 4, ventaId: 1 });

      expect(splits).toEqual([
        { stockId: 1, ubicacionId: 1, cantidad: 2 },
        { stockId: 2, ubicacionId: 2, cantidad: 2 },
      ]);
    });

    it('lanza error si el stock total ya no alcanza (condición de carrera)', async () => {
      tx.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 1, ubicacionId: 1, ubicacion: { tipo: 'online' } }]);
      await expect(service.decrementForSale(tx, { itemId: 10, cantidad: 5, ventaId: 1 })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('registra un AjusteStock tipo VENTA por cada ubicación de la que descontó', async () => {
      tx.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 10, ubicacionId: 1, ubicacion: { tipo: 'online' } }]);
      await service.decrementForSale(tx, { itemId: 10, cantidad: 3, ventaId: 77, usuarioId: 5 });
      expect(tx.ajusteStock.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ tipo: 'VENTA', cantidad: 3, usuarioId: 5, motivo: 'Venta #77' }) }),
      );
    });

    it('restringe la búsqueda a una sola ubicación cuando viene ubicacionId (venta POS)', async () => {
      tx.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 10, ubicacionId: 3, ubicacion: { tipo: 'tienda' } }]);
      await service.decrementForSale(tx, { itemId: 10, cantidad: 1, ventaId: 1, ubicacionId: 3 });
      expect(tx.stock.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ ubicacionId: 3 }) }),
      );
    });

    it('si el UPDATE condicional falla (otra venta concurrente ya decrementó la fila), releer y reintentar en vez de dejar la fila en negativo', async () => {
      // La lectura inicial ve cantidad=10 (stale), pero en el momento del
      // UPDATE otra transacción ya dejó la fila en 0 — debe releer el valor
      // real y, al no alcanzar, lanzar el error en vez de decrementar igual.
      tx.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 10, ubicacionId: 1, ubicacion: { tipo: 'online' } }]);
      tx.stock.updateMany.mockResolvedValueOnce({ count: 0 });
      tx.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 0 });

      await expect(service.decrementForSale(tx, { itemId: 10, cantidad: 1, ventaId: 1 })).rejects.toThrow(
        BadRequestException,
      );

      expect(tx.stock.updateMany).toHaveBeenCalledWith({
        where: { id: 1, cantidad: { gte: 1 } },
        data: { cantidad: { decrement: 1 } },
      });
      expect(tx.stock.findUnique).toHaveBeenCalledWith({ where: { id: 1 } });
    });

    it('si el UPDATE condicional falla pero releyendo sí alcanza, reintenta con el valor real y descuenta exactamente eso', async () => {
      tx.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 10, ubicacionId: 1, ubicacion: { tipo: 'online' } }]);
      tx.stock.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });
      tx.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 3 });

      const splits = await service.decrementForSale(tx, { itemId: 10, cantidad: 3, ventaId: 1 });

      expect(tx.stock.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: 1, cantidad: { gte: 3 } },
        data: { cantidad: { decrement: 3 } },
      });
      expect(splits).toEqual([{ stockId: 1, ubicacionId: 1, cantidad: 3 }]);
    });
  });

  describe('getStock', () => {
    it('calcula disponible (cantidad - reservado) y el semáforo de alerta', async () => {
      prisma.stock.findMany.mockResolvedValue([
        { id: 1, cantidad: 0, reservado: 0 },
        { id: 2, cantidad: 3, reservado: 1 },
        { id: 3, cantidad: 20, reservado: 0 },
      ]);
      const result = await service.getStock();
      expect(result[0]).toMatchObject({ disponible: 0, alerta: 'ROJO' });
      expect(result[1]).toMatchObject({ disponible: 2, alerta: 'AMARILLO' });
      expect(result[2]).toMatchObject({ disponible: 20, alerta: 'VERDE' });
    });
  });

  describe('adjust', () => {
    it('rechaza si no envían stockId ni (itemId + ubicacionId)', async () => {
      await expect(service.adjust({ tipo: 'ENTRADA', cantidad: 1 } as any)).rejects.toThrow(BadRequestException);
    });

    it('crea el registro de stock en 0 si no existe para itemId+ubicacionId', async () => {
      prisma.stock.findUnique.mockResolvedValue(null);
      prisma.stock.create.mockResolvedValue({ id: 9, cantidad: 0 });
      prisma.$transaction.mockResolvedValue([{ id: 9, cantidad: 5 }, { id: 1 }]);

      await service.adjust({ itemId: 1, ubicacionId: 2, tipo: 'ENTRADA', cantidad: 5 });

      expect(prisma.stock.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ itemId: 1, ubicacionId: 2, cantidad: 0 }) }),
      );
    });

    it('rechaza cantidad negativa o no numérica', async () => {
      prisma.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 10 });
      await expect(service.adjust({ stockId: 1, tipo: 'AJUSTE', cantidad: -5 })).rejects.toThrow(BadRequestException);
    });

    it('SALIDA rechaza si deja el stock negativo', async () => {
      prisma.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 3 });
      await expect(service.adjust({ stockId: 1, tipo: 'SALIDA', cantidad: 5 })).rejects.toThrow(BadRequestException);
    });

    it('ENTRADA suma a la cantidad actual', async () => {
      prisma.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 3 });
      prisma.$transaction.mockResolvedValue([{ id: 1, cantidad: 8 }, { id: 1 }]);

      await service.adjust({ stockId: 1, tipo: 'ENTRADA', cantidad: 5 });

      expect(prisma.stock.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { cantidad: 8 } });
      expect(gateway.emitSync).toHaveBeenCalledWith('inventario', { stockId: 1 });
    });

    it('AJUSTE fija el valor absoluto en vez de sumar/restar', async () => {
      prisma.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 100 });
      prisma.$transaction.mockResolvedValue([{ id: 1, cantidad: 7 }, { id: 1 }]);

      await service.adjust({ stockId: 1, tipo: 'AJUSTE', cantidad: 7 });

      expect(prisma.stock.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { cantidad: 7 } });
    });
  });

  describe('transfer', () => {
    it('rechaza si origen y destino son la misma ubicación', async () => {
      await expect(
        service.transfer({ itemId: 1, origenId: 1, destinoId: 1, cantidad: 5, usuarioId: 1 }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.stock.findUnique).not.toHaveBeenCalled();
    });

    it('rechaza si el origen no tiene stock suficiente', async () => {
      prisma.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 2 });
      await expect(
        service.transfer({ itemId: 1, origenId: 1, destinoId: 2, cantidad: 5, usuarioId: 1 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el origen no existe', async () => {
      prisma.stock.findUnique.mockResolvedValue(null);
      await expect(
        service.transfer({ itemId: 1, origenId: 1, destinoId: 2, cantidad: 5, usuarioId: 1 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('descuenta del origen, suma al destino y deja registro del movimiento', async () => {
      prisma.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 10 });

      const result = await service.transfer({ itemId: 1, origenId: 1, destinoId: 2, cantidad: 4, usuarioId: 9 });

      expect(tx.stock.updateMany).toHaveBeenCalledWith({
        where: { id: 1, cantidad: { gte: 4 } },
        data: { cantidad: { decrement: 4 } },
      });
      expect(tx.stock.upsert).toHaveBeenCalled();
      expect(tx.movimientoStock.create).toHaveBeenCalled();
      expect(result).toEqual({ message: 'Transferencia exitosa' });
      expect(gateway.emitSync).toHaveBeenCalledWith('inventario', { itemId: 1 });
    });

    it('rechaza si el UPDATE condicional falla por una transferencia/venta concurrente que ya dejó sin stock suficiente', async () => {
      prisma.stock.findUnique.mockResolvedValue({ id: 1, cantidad: 10 });
      tx.stock.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.transfer({ itemId: 1, origenId: 1, destinoId: 2, cantidad: 4, usuarioId: 9 }),
      ).rejects.toThrow(BadRequestException);
      expect(tx.stock.upsert).not.toHaveBeenCalled();
    });
  });

  describe('setStock', () => {
    it('rechaza cantidad negativa', async () => {
      await expect(service.setStock(1, 2, -5)).rejects.toThrow(BadRequestException);
      expect(prisma.stock.upsert).not.toHaveBeenCalled();
    });

    it('acepta cantidad 0 o positiva', async () => {
      prisma.stock.upsert.mockResolvedValue({ id: 1, cantidad: 0 });
      await service.setStock(1, 2, 0);
      expect(prisma.stock.upsert).toHaveBeenCalled();
    });
  });

  describe('getAlerts', () => {
    it('solo trae stocks con cantidad <= 10 y arma el semáforo', async () => {
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 5, item: { producto: {} }, ubicacion: {} }]);
      const result = await service.getAlerts();
      expect(prisma.stock.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { cantidad: { lte: 10 } } }),
      );
      expect(result[0].alerta).toBe('AMARILLO');
    });
  });

  describe('deleteUbicacion', () => {
    it('hace soft-delete (marca inactiva) si la ubicación tiene stocks asociados', async () => {
      prisma.stock.count.mockResolvedValue(3);
      prisma.ubicacion.update.mockResolvedValue({ id: 1, activa: false });

      await service.deleteUbicacion(1);

      expect(prisma.ubicacion.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { activa: false } });
      expect(prisma.ubicacion.delete).not.toHaveBeenCalled();
    });

    it('borra de verdad si la ubicación nunca tuvo stocks', async () => {
      prisma.stock.count.mockResolvedValue(0);
      prisma.ubicacion.delete.mockResolvedValue({ id: 1 });

      await service.deleteUbicacion(1);

      expect(prisma.ubicacion.delete).toHaveBeenCalledWith({ where: { id: 1 } });
      expect(prisma.ubicacion.update).not.toHaveBeenCalled();
    });
  });
});
