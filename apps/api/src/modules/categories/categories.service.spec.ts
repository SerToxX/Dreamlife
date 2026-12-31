import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CategoriesService } from './categories.service';

describe('CategoriesService', () => {
  let service: CategoriesService;
  let prisma: any;
  let gateway: any;

  beforeEach(() => {
    prisma = {
      categoria: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(), count: jest.fn() },
      producto: { count: jest.fn() },
    };
    gateway = { emitSync: jest.fn(), emitPublicSync: jest.fn() };
    service = new CategoriesService(prisma, gateway);
  });

  describe('findOne', () => {
    it('lanza NotFoundException si la categoría no existe', async () => {
      prisma.categoria.findUnique.mockResolvedValue(null);
      await expect(service.findOne(1)).rejects.toThrow(NotFoundException);
    });
  });

  describe('create', () => {
    it('genera el slug a partir del nombre quitando tildes y caracteres especiales', async () => {
      prisma.categoria.create.mockResolvedValue({ id: 1 });
      await service.create({ nombre: 'Tazas Personalizadas Ñandú!' });
      expect(prisma.categoria.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ slug: 'tazas-personalizadas-nandu' }) }),
      );
    });

    it('usa el slug explícito si lo mandan, en vez de generarlo', async () => {
      prisma.categoria.create.mockResolvedValue({ id: 1 });
      await service.create({ nombre: 'Tazas', slug: 'mi-slug-custom' });
      expect(prisma.categoria.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ slug: 'mi-slug-custom' }) }),
      );
    });

    it('guarda padreId null cuando es una categoría raíz', async () => {
      prisma.categoria.create.mockResolvedValue({ id: 1 });
      await service.create({ nombre: 'Raíz' });
      expect(prisma.categoria.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ padreId: null }) }),
      );
    });

    it('notifica por el canal interno y el público', async () => {
      prisma.categoria.create.mockResolvedValue({ id: 1 });
      await service.create({ nombre: 'Tazas' });
      expect(gateway.emitSync).toHaveBeenCalledWith('categorias');
      expect(gateway.emitPublicSync).toHaveBeenCalledWith('categorias');
    });
  });

  describe('remove', () => {
    it('rechaza si tiene productos asociados', async () => {
      prisma.producto.count.mockResolvedValue(3);
      await expect(service.remove(1)).rejects.toThrow(BadRequestException);
      expect(prisma.categoria.delete).not.toHaveBeenCalled();
    });

    it('rechaza si tiene subcategorías, aunque no tenga productos', async () => {
      prisma.producto.count.mockResolvedValue(0);
      prisma.categoria.count.mockResolvedValue(2);
      await expect(service.remove(1)).rejects.toThrow(BadRequestException);
      expect(prisma.categoria.delete).not.toHaveBeenCalled();
    });

    it('borra la categoría cuando no tiene productos ni subcategorías', async () => {
      prisma.producto.count.mockResolvedValue(0);
      prisma.categoria.count.mockResolvedValue(0);
      prisma.categoria.delete.mockResolvedValue({ id: 1 });

      await service.remove(1);

      expect(prisma.categoria.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    });
  });

  describe('update', () => {
    it('no toca padreId cuando no viene en el body (edición parcial no debe huerfanar la categoría)', async () => {
      prisma.categoria.update.mockResolvedValue({ id: 1 });
      await service.update(1, { nombre: 'X', slug: 'x' });
      const data = prisma.categoria.update.mock.calls[0][0].data;
      expect('padreId' in data).toBe(false);
    });

    it('permite limpiar el padre mandando padreId: null explícitamente', async () => {
      prisma.categoria.update.mockResolvedValue({ id: 1 });
      await service.update(1, { nombre: 'X', slug: 'x', padreId: null });
      expect(prisma.categoria.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ padreId: null }) }),
      );
    });

    it('actualiza padreId cuando viene en el body', async () => {
      prisma.categoria.update.mockResolvedValue({ id: 1 });
      await service.update(1, { nombre: 'X', slug: 'x', padreId: 5 });
      expect(prisma.categoria.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ padreId: 5 }) }),
      );
    });
  });
});
