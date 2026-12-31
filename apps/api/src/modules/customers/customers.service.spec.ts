import { ConflictException, NotFoundException } from '@nestjs/common';
import { CustomersService } from './customers.service';

describe('CustomersService', () => {
  let service: CustomersService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      cliente: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    };
    service = new CustomersService(prisma);
  });

  describe('findAll', () => {
    it('nunca selecciona el hash de la contraseña', async () => {
      await service.findAll();
      const select = prisma.cliente.findMany.mock.calls[0][0].select;
      expect(select).not.toHaveProperty('contrasena');
    });

    it('sin término de búsqueda trae todos los clientes', async () => {
      await service.findAll();
      expect(prisma.cliente.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    });

    it('busca por nombre, apellido, correo o dni cuando viene un término', async () => {
      await service.findAll('juan');
      const where = prisma.cliente.findMany.mock.calls[0][0].where;
      expect(where.OR).toHaveLength(4);
    });
  });

  describe('findOne', () => {
    it('lanza NotFoundException si el cliente no existe', async () => {
      prisma.cliente.findUnique.mockResolvedValue(null);
      await expect(service.findOne(1)).rejects.toThrow(NotFoundException);
    });

    it('nunca selecciona el hash de la contraseña', async () => {
      prisma.cliente.findUnique.mockResolvedValue({ id: 1 });
      await service.findOne(1);
      const select = prisma.cliente.findUnique.mock.calls[0][0].select;
      expect(select).not.toHaveProperty('contrasena');
    });
  });

  describe('update', () => {
    it('ignora correo y contrasena aunque vengan en el body (no se pueden cambiar por este endpoint)', async () => {
      prisma.cliente.update.mockResolvedValue({ id: 1 });
      await service.update(1, { correo: 'nuevo@x.com', contrasena: 'hack', nombre: 'Nuevo' });
      const data = prisma.cliente.update.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('correo');
      expect(data).not.toHaveProperty('contrasena');
      expect(data).toEqual({ nombre: 'Nuevo' });
    });

    it('rechaza si el DNI ya pertenece a otro cliente', async () => {
      prisma.cliente.findUnique.mockResolvedValue({ id: 2 });
      await expect(service.update(1, { dni: '12345678' })).rejects.toThrow(ConflictException);
    });

    it('permite guardar el mismo DNI que ya tenía el propio cliente', async () => {
      prisma.cliente.findUnique.mockResolvedValue({ id: 1 });
      prisma.cliente.update.mockResolvedValue({ id: 1, dni: '12345678' });
      await expect(service.update(1, { dni: '12345678' })).resolves.toBeDefined();
    });
  });
});
