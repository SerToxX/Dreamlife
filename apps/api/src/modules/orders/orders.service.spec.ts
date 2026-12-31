import { NotFoundException, BadRequestException } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { CLIENTE_SAFE_SELECT, USUARIO_SAFE_SELECT } from '../../common/prisma/safe-select';

describe('OrdersService', () => {
  let service: OrdersService;
  let prisma: any;
  let gateway: any;

  beforeEach(() => {
    prisma = {
      venta: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), update: jest.fn() },
      pedidoPersonalizado: { findMany: jest.fn().mockResolvedValue([]) },
      cliente: { findUnique: jest.fn() },
    };
    gateway = { emitSync: jest.fn(), emitClienteSync: jest.fn() };
    service = new OrdersService(prisma, gateway);
  });

  describe('findAll', () => {
    it('nunca trae el hash de la contraseña del cliente/usuario (regresión del fix de seguridad)', async () => {
      await service.findAll({});
      const call = prisma.venta.findMany.mock.calls[0][0];
      expect(call.include.cliente.select).toEqual(CLIENTE_SAFE_SELECT);
      expect(call.include.usuario.select).toEqual(USUARIO_SAFE_SELECT);
      expect(call.include.cliente.select).not.toHaveProperty('contrasena');
    });

    it('filtra por estado y clienteId cuando vienen en el query', async () => {
      await service.findAll({ estado: 'CONFIRMADA', clienteId: 5 });
      expect(prisma.venta.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { estado: 'CONFIRMADA', clienteId: 5 } }),
      );
    });

    it('no incluye pedidos personalizados cuando se filtra por estado (no tienen ese campo)', async () => {
      await service.findAll({ estado: 'CONFIRMADA' });
      expect(prisma.pedidoPersonalizado.findMany).not.toHaveBeenCalled();
    });

    it('fusiona ventas y pedidos personalizados ordenados por fecha descendente', async () => {
      prisma.venta.findMany.mockResolvedValue([{ id: 1, createdAt: new Date('2024-01-01') }]);
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([
        { id: 2, createdAt: new Date('2024-06-01'), precioEstimado: 50 },
      ]);

      const result = await service.findAll({});

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({ id: 2, origen: 'personalizado', total: 50 });
      expect(result[1]).toMatchObject({ id: 1, origen: 'venta' });
    });

    it('calcula paginación con skip/take a partir de page y limit', async () => {
      await service.findAll({ page: 3, limit: 20 });
      expect(prisma.venta.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 40, take: 20 }));
    });

    it('no agrega personalizados en páginas > 1 (no están paginados en BD, se duplicarían)', async () => {
      await service.findAll({ page: 2 });
      expect(prisma.pedidoPersonalizado.findMany).not.toHaveBeenCalled();
    });

    it('recorta el resultado combinado al limit pedido', async () => {
      prisma.venta.findMany.mockResolvedValue([{ id: 1, createdAt: new Date('2024-01-01') }]);
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([
        { id: 2, createdAt: new Date('2024-06-01'), precioEstimado: 50 },
        { id: 3, createdAt: new Date('2024-05-01'), precioEstimado: 30 },
      ]);

      const result = await service.findAll({ limit: 2 });

      expect(result).toHaveLength(2);
    });
  });

  describe('findOne', () => {
    it('lanza NotFoundException si el pedido no existe', async () => {
      prisma.venta.findUnique.mockResolvedValue(null);
      await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
    });

    it('devuelve el pedido cuando existe', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: 5 });
      const result = await service.findOne(1);
      expect(result).toEqual({ id: 1, clienteId: 5 });
    });
  });

  describe('updateStatus', () => {
    it('actualiza el estado y notifica al cliente dueño del pedido y al canal general', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: 5, estado: 'EN_PREPARACION' });
      prisma.venta.update.mockResolvedValue({ id: 1, estado: 'ENVIADO' });

      await service.updateStatus(1, 'ENVIADO');

      expect(prisma.venta.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { estado: 'ENVIADO' } });
      expect(gateway.emitClienteSync).toHaveBeenCalledWith(5, 'my-orders', { id: 1 });
      expect(gateway.emitSync).toHaveBeenCalledWith('orders', { id: 1 });
    });

    it('no notifica al cliente si el pedido no tiene uno asignado', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: null, estado: 'EN_PREPARACION' });
      prisma.venta.update.mockResolvedValue({ id: 1, estado: 'ENVIADO' });

      await service.updateStatus(1, 'ENVIADO');

      expect(gateway.emitClienteSync).not.toHaveBeenCalled();
    });

    it('rechaza un estado que no existe en VentaEstado', async () => {
      await expect(service.updateStatus(1, 'NO_EXISTE')).rejects.toThrow(BadRequestException);
      expect(prisma.venta.findUnique).not.toHaveBeenCalled();
    });

    it('rechaza una transición inválida (ej. reabrir un pedido ya ENTREGADO)', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: null, estado: 'ENTREGADO' });
      await expect(service.updateStatus(1, 'PENDIENTE')).rejects.toThrow(BadRequestException);
      expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    it('permite la transición "idéntica" (mismo estado actual) como no-op', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: null, estado: 'CANCELADO' });
      prisma.venta.update.mockResolvedValue({ id: 1, estado: 'CANCELADO' });
      await expect(service.updateStatus(1, 'CANCELADO')).resolves.toBeDefined();
    });
  });

  describe('cancel', () => {
    it('delega en updateStatus con estado CANCELADO', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: null, estado: 'PENDIENTE' });
      prisma.venta.update.mockResolvedValue({ id: 1, estado: 'CANCELADO' });

      await service.cancel(1);

      expect(prisma.venta.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { estado: 'CANCELADO' } });
    });

    it('rechaza cancelar un pedido ya ENTREGADO', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: null, estado: 'ENTREGADO' });
      await expect(service.cancel(1)).rejects.toThrow(BadRequestException);
      expect(prisma.venta.update).not.toHaveBeenCalled();
    });
  });

  describe('linkToCustomer', () => {
    it('rechaza si el pedido ya tiene un cliente asignado', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: 5 });
      await expect(service.linkToCustomer(1, 'alguien@x.com')).rejects.toThrow(
        'Este pedido ya tiene un cliente asignado',
      );
    });

    it('lanza NotFoundException si no existe cliente con ese correo', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: null });
      prisma.cliente.findUnique.mockResolvedValue(null);
      await expect(service.linkToCustomer(1, 'nadie@x.com')).rejects.toThrow(NotFoundException);
    });

    it('vincula el pedido al cliente encontrado por correo', async () => {
      prisma.venta.findUnique.mockResolvedValue({ id: 1, clienteId: null });
      prisma.cliente.findUnique.mockResolvedValue({ id: 8, correo: 'si@x.com' });
      prisma.venta.update.mockResolvedValue({ id: 1, clienteId: 8 });

      await service.linkToCustomer(1, 'si@x.com');

      expect(prisma.venta.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { clienteId: 8 } });
    });
  });
});
