import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CustomOrdersService } from './custom-orders.service';

const datosPagoValidos = () => ({
  nombreComprador: 'Juan Perez',
  correoComprador: 'juan@x.com',
  telefonoComprador: '999999999',
  tipoDocumento: 'DNI',
  numeroDocumento: '12345678',
  direccionEnvio: 'Av. Siempre Viva 123',
  distrito: 'Miraflores',
  provincia: 'Lima',
  departamento: 'Lima',
  metodoPago: 'EFECTIVO',
});

describe('CustomOrdersService', () => {
  let service: CustomOrdersService;
  let prisma: any;
  let gateway: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      venta: { create: jest.fn() },
      ventaDetalle: { create: jest.fn() },
      pago: { create: jest.fn() },
      envio: { create: jest.fn() },
      pedidoPersonalizado: { updateMany: jest.fn() },
      cliente: { update: jest.fn() },
    };
    prisma = {
      pedidoPersonalizado: { findMany: jest.fn(), findUnique: jest.fn(), createMany: jest.fn(), update: jest.fn() },
      productoItem: { findUnique: jest.fn(), create: jest.fn() },
      producto: { create: jest.fn() },
      $transaction: jest.fn((cb: any) => cb(tx)),
    };
    gateway = { emitSync: jest.fn(), emitClienteSync: jest.fn() };
    service = new CustomOrdersService(prisma, gateway);
  });

  describe('createBatch', () => {
    it('rechaza sin items', async () => {
      await expect(service.createBatch(1, [])).rejects.toThrow(BadRequestException);
    });

    it('agrupa todos los items bajo el mismo grupoId', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([]);
      await service.createBatch(1, [{ descripcion: 'Taza' }, { descripcion: 'Camiseta' }]);
      const data = prisma.pedidoPersonalizado.createMany.mock.calls[0][0].data;
      expect(data[0].grupoId).toBe(data[1].grupoId);
    });

    it('usa "Personalizado" como tipo por defecto si no se especifica', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([]);
      await service.createBatch(1, [{ descripcion: 'Taza' }]);
      const data = prisma.pedidoPersonalizado.createMany.mock.calls[0][0].data;
      expect(data[0].tipo).toBe('Personalizado');
    });
  });

  describe('cotizar', () => {
    it('lanza NotFoundException si la solicitud no existe', async () => {
      prisma.pedidoPersonalizado.findUnique.mockResolvedValue(null);
      await expect(service.cotizar(1, 100, 'nota', 'COTIZADO')).rejects.toThrow(NotFoundException);
    });

    it('guarda la cotización anterior en el historial antes de reemplazarla', async () => {
      prisma.pedidoPersonalizado.findUnique.mockResolvedValue({
        id: 1, precioEstimado: 80, notasInternas: 'vieja nota', updatedAt: new Date('2024-01-01'), historialCotizaciones: [],
      });
      prisma.pedidoPersonalizado.update.mockResolvedValue({ id: 1, clienteId: 5 });

      await service.cotizar(1, 120, 'nueva nota', 'COTIZADO');

      const data = prisma.pedidoPersonalizado.update.mock.calls[0][0].data;
      expect(data.historialCotizaciones).toEqual([{ precio: 80, notas: 'vieja nota', fecha: new Date('2024-01-01') }]);
      expect(data.precioEstimado).toBe(120);
    });

    it('no agrega nada al historial si es la primera cotización (nunca tuvo precio)', async () => {
      prisma.pedidoPersonalizado.findUnique.mockResolvedValue({ id: 1, precioEstimado: null, historialCotizaciones: [] });
      prisma.pedidoPersonalizado.update.mockResolvedValue({ id: 1, clienteId: 5 });

      await service.cotizar(1, 100, 'primera', 'COTIZADO');

      const data = prisma.pedidoPersonalizado.update.mock.calls[0][0].data;
      expect(data.historialCotizaciones).toEqual([]);
    });

    it('acumula el historial existente en vez de sobrescribirlo', async () => {
      prisma.pedidoPersonalizado.findUnique.mockResolvedValue({
        id: 1, precioEstimado: 80, notasInternas: null, updatedAt: new Date('2024-02-01'),
        historialCotizaciones: [{ precio: 50, notas: null, fecha: new Date('2024-01-01') }],
      });
      prisma.pedidoPersonalizado.update.mockResolvedValue({ id: 1, clienteId: 5 });

      await service.cotizar(1, 120, null as any, 'COTIZADO');

      const data = prisma.pedidoPersonalizado.update.mock.calls[0][0].data;
      expect(data.historialCotizaciones).toHaveLength(2);
    });
  });

  describe('update', () => {
    it('delega en cotizar() cuando viene precioEstimado (no pierde el historial)', async () => {
      prisma.pedidoPersonalizado.findUnique.mockResolvedValue({ id: 1, precioEstimado: null, historialCotizaciones: [] });
      prisma.pedidoPersonalizado.update.mockResolvedValue({ id: 1, clienteId: 5 });

      await service.update(1, { precioEstimado: 150, notasInternas: 'ok' });

      expect(prisma.pedidoPersonalizado.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ precioEstimado: 150 }) }),
      );
    });

    it('hace un update directo cuando no viene precioEstimado', async () => {
      prisma.pedidoPersonalizado.update.mockResolvedValue({ id: 1, clienteId: 5 });
      await service.update(1, { estado: 'EN_PROCESO' });
      expect(prisma.pedidoPersonalizado.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { estado: 'EN_PROCESO' } });
    });
  });

  describe('pagarGrupo', () => {
    it('rechaza tipo de documento inválido', async () => {
      await expect(
        service.pagarGrupo('g1', 1, { ...datosPagoValidos(), tipoDocumento: 'OTRO' } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza si faltan datos del comprador', async () => {
      const datos = datosPagoValidos();
      delete (datos as any).nombreComprador;
      await expect(service.pagarGrupo('g1', 1, datos as any)).rejects.toThrow(BadRequestException);
    });

    it('lanza NotFoundException si el grupo no existe', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([]);
      await expect(service.pagarGrupo('g1', 1, datosPagoValidos() as any)).rejects.toThrow(NotFoundException);
    });

    it('rechaza (Forbidden) si el grupo pertenece a otro cliente', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([{ id: 1, clienteId: 999, estado: 'COTIZADO', precioEstimado: 50, pagado: false }]);
      await expect(service.pagarGrupo('g1', 1, datosPagoValidos() as any)).rejects.toThrow(ForbiddenException);
    });

    it('rechaza si alguna solicitud del grupo ya fue pagada', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([{ id: 1, clienteId: 1, estado: 'COTIZADO', precioEstimado: 50, pagado: true }]);
      await expect(service.pagarGrupo('g1', 1, datosPagoValidos() as any)).rejects.toThrow(BadRequestException);
    });

    it('rechaza si alguna solicitud todavía no está cotizada', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([{ id: 1, clienteId: 1, estado: 'PENDIENTE', precioEstimado: null, pagado: false }]);
      await expect(service.pagarGrupo('g1', 1, datosPagoValidos() as any)).rejects.toThrow(BadRequestException);
    });

    it('reutiliza el item placeholder existente en vez de crear uno nuevo', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([
        { id: 1, clienteId: 1, estado: 'COTIZADO', precioEstimado: 100, pagado: false, tipo: 'Taza' },
      ]);
      prisma.productoItem.findUnique.mockResolvedValue({ id: 99, codigoSku: 'PERSONALIZADO' });
      tx.venta.create.mockResolvedValue({ id: 10, total: 100 });

      await service.pagarGrupo('g1', 1, datosPagoValidos() as any);

      expect(prisma.producto.create).not.toHaveBeenCalled();
      expect(tx.ventaDetalle.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ itemId: 99 }) }),
      );
    });

    it('suma el precioEstimado de todos los items del grupo como total de la venta', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([
        { id: 1, clienteId: 1, estado: 'COTIZADO', precioEstimado: 100, pagado: false, tipo: 'Taza' },
        { id: 2, clienteId: 1, estado: 'COTIZADO', precioEstimado: 50, pagado: false, tipo: 'Llavero' },
      ]);
      prisma.productoItem.findUnique.mockResolvedValue({ id: 99 });
      tx.venta.create.mockResolvedValue({ id: 10, total: 150 });

      const result = await service.pagarGrupo('g1', 1, datosPagoValidos() as any);

      expect(tx.venta.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ total: 150 }) }));
      expect(result).toEqual(expect.objectContaining({ ventaId: 10, total: 150 }));
    });

    it('marca todo el grupo como pagado y suma puntos al cliente', async () => {
      prisma.pedidoPersonalizado.findMany.mockResolvedValue([
        { id: 1, clienteId: 1, estado: 'COTIZADO', precioEstimado: 100, pagado: false, tipo: 'Taza' },
      ]);
      prisma.productoItem.findUnique.mockResolvedValue({ id: 99 });
      tx.venta.create.mockResolvedValue({ id: 10, total: 100 });

      await service.pagarGrupo('g1', 1, datosPagoValidos() as any);

      expect(tx.pedidoPersonalizado.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { grupoId: 'g1' }, data: expect.objectContaining({ pagado: true, estado: 'APROBADO', ventaId: 10 }) }),
      );
      expect(tx.cliente.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { puntos: { increment: 100 } } });
    });
  });
});
