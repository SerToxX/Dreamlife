import { ConflictException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { UsersService } from './users.service';

jest.mock('bcryptjs');

describe('UsersService', () => {
  let service: UsersService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      usuario: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
      rol: { findMany: jest.fn() },
    };
    service = new UsersService(prisma);
    jest.clearAllMocks();
    (bcrypt.hash as jest.Mock).mockReset();
  });

  describe('findAll / findOne', () => {
    it('nunca selecciona el hash de la contraseña', async () => {
      await service.findAll();
      const select = prisma.usuario.findMany.mock.calls[0][0].select;
      expect(select).not.toHaveProperty('contrasena');
    });
  });

  describe('create', () => {
    it('rechaza si ya existe un usuario con ese correo', async () => {
      prisma.usuario.findUnique.mockResolvedValue({ id: 1 });
      await expect(service.create({ correo: 'dup@x.com', contrasena: '123456' })).rejects.toThrow(ConflictException);
    });

    it('hashea la contraseña antes de guardarla (nunca texto plano)', async () => {
      prisma.usuario.findUnique.mockResolvedValue(null);
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');
      prisma.usuario.create.mockResolvedValue({ id: 1 });

      await service.create({ correo: 'x@x.com', contrasena: 'plano123', nombre: 'Test', rolId: '2' });

      expect(bcrypt.hash).toHaveBeenCalledWith('plano123', 12);
      expect(prisma.usuario.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ contrasena: 'hashed' }) }),
      );
    });

    it('por defecto crea el usuario activo si no se especifica', async () => {
      prisma.usuario.findUnique.mockResolvedValue(null);
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');
      prisma.usuario.create.mockResolvedValue({ id: 1 });

      await service.create({ correo: 'x@x.com', contrasena: '123456', nombre: 'Test', rolId: '2' });

      expect(prisma.usuario.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ activo: true }) }),
      );
    });
  });

  describe('update', () => {
    it('solo actualiza los campos presentes en el dto (parcial)', async () => {
      prisma.usuario.update.mockResolvedValue({ id: 1 });
      await service.update(1, { nombre: 'Nuevo' });
      expect(prisma.usuario.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { nombre: 'Nuevo' }, select: expect.anything() });
    });

    it('rechaza cambiar el correo a uno que ya usa otro usuario', async () => {
      prisma.usuario.findUnique.mockResolvedValue({ id: 2 });
      await expect(service.update(1, { correo: 'otro@x.com' })).rejects.toThrow(ConflictException);
    });

    it('permite mantener el mismo correo que ya tenía el propio usuario', async () => {
      prisma.usuario.findUnique.mockResolvedValue({ id: 1 });
      prisma.usuario.update.mockResolvedValue({ id: 1 });
      await expect(service.update(1, { correo: 'mismo@x.com' })).resolves.toBeDefined();
    });

    it('rehashea la contraseña solo si viene una nueva', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('nuevo-hash');
      prisma.usuario.update.mockResolvedValue({ id: 1 });

      await service.update(1, { contrasena: 'nueva123' });

      expect(prisma.usuario.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { contrasena: 'nuevo-hash' } }),
      );
    });

    it('no toca la contraseña si no viene en el dto', async () => {
      prisma.usuario.update.mockResolvedValue({ id: 1 });
      await service.update(1, { nombre: 'Solo nombre' });
      expect(bcrypt.hash).not.toHaveBeenCalled();
    });
  });
});
