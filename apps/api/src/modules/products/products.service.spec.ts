import { NotFoundException, BadRequestException } from '@nestjs/common';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn().mockReturnValue(true),
  mkdirSync: jest.fn(),
}));
jest.mock('fs/promises', () => ({
  ...jest.requireActual('fs/promises'),
  unlink: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('sharp', () => jest.fn());

import { existsSync, mkdirSync } from 'fs';
import { unlink } from 'fs/promises';
import { ProductsService } from './products.service';

const sharp = jest.requireMock('sharp') as unknown as jest.Mock;

describe('ProductsService', () => {
  let service: ProductsService;
  let prisma: any;
  let gateway: any;

  beforeEach(() => {
    prisma = {
      producto: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        aggregate: jest.fn(),
      },
      productoItem: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
      categoria: { findMany: jest.fn().mockResolvedValue([]) },
      imagen: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn(), delete: jest.fn() },
      variante: { create: jest.fn() },
      cliente: { count: jest.fn() },
    };
    gateway = { emitSync: jest.fn(), emitPublicSync: jest.fn() };
    jest.clearAllMocks();
    (existsSync as jest.Mock).mockReturnValue(true);
    (unlink as jest.Mock).mockResolvedValue(undefined);
    const sharpChain = { resize: jest.fn().mockReturnThis(), webp: jest.fn().mockReturnThis(), toFile: jest.fn().mockResolvedValue(undefined) };
    sharp.mockReturnValue(sharpChain);
    service = new ProductsService(prisma, gateway);
  });

  describe('findAll', () => {
    it('solo trae productos activos por defecto', async () => {
      await service.findAll({});
      expect(prisma.producto.count).toHaveBeenCalledWith({ where: { activo: true } });
    });

    it('ignora minPrecio/maxPrecio cuando llegan como string vacío (no genera NaN)', async () => {
      await service.findAll({ minPrecio: '' as any, maxPrecio: undefined });
      const where = prisma.producto.count.mock.calls[0][0].where;
      expect(where.precioBase).toBeUndefined();
    });

    it('arma el rango de precioBase cuando minPrecio/maxPrecio son válidos', async () => {
      await service.findAll({ minPrecio: 10 as any, maxPrecio: 100 as any });
      const where = prisma.producto.count.mock.calls[0][0].where;
      expect(where.precioBase).toEqual({ gte: 10, lte: 100 });
    });

    it('incluye los productos de categorías hijas cuando se filtra por categoriaId', async () => {
      prisma.categoria.findMany.mockResolvedValue([{ id: 20 }, { id: 21 }]);
      await service.findAll({ categoriaId: 10 });
      const where = prisma.producto.count.mock.calls[0][0].where;
      expect(where.categoriaId).toEqual({ in: [10, 20, 21] });
    });

    it('calcula totalPages redondeando hacia arriba', async () => {
      prisma.producto.count.mockResolvedValue(21);
      const result = await service.findAll({ limit: 10 });
      expect(result.totalPages).toBe(3);
    });

    it('recorta a solo la primera imagen aunque el producto tenga varias', async () => {
      prisma.producto.findMany.mockResolvedValue([{ id: 1, imagenes: [{ id: 1 }, { id: 2 }, { id: 3 }] }]);
      const result = await service.findAll({});
      expect(result.data[0].imagenes).toHaveLength(1);
    });
  });

  describe('findOne', () => {
    it('lanza NotFoundException si el producto no existe', async () => {
      prisma.producto.findUnique.mockResolvedValue(null);
      await expect(service.findOne(404)).rejects.toThrow(NotFoundException);
    });
  });

  describe('create', () => {
    it('crea el producto y notifica por los canales interno y público', async () => {
      prisma.producto.create.mockResolvedValue({ id: 1 });
      prisma.producto.findUnique.mockResolvedValue({ id: 1 });

      await service.create({ nombre: 'P', precioBase: 10 } as any);

      expect(gateway.emitSync).toHaveBeenCalledWith('productos', { id: 1 });
      expect(gateway.emitPublicSync).toHaveBeenCalledWith('productos', { id: 1 });
    });

    it('crea la imagen inicial solo si se envía', async () => {
      prisma.producto.create.mockResolvedValue({ id: 1 });
      prisma.producto.findUnique.mockResolvedValue({ id: 1 });

      await service.create({ nombre: 'P', precioBase: 10, imagen: 'foto.jpg' } as any);

      expect(prisma.imagen.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ productoId: 1, url: 'foto.jpg' }) }),
      );
    });
  });

  describe('update — manejo de imagen', () => {
    beforeEach(() => {
      prisma.producto.findUnique.mockResolvedValue({ id: 1 });
      prisma.producto.update.mockResolvedValue({ id: 1 });
    });

    it('borra la imagen existente cuando llega string vacío ("quitar imagen")', async () => {
      prisma.imagen.findFirst.mockResolvedValue({ id: 5 });
      await service.update(1, { imagen: '' } as any);
      expect(prisma.imagen.delete).toHaveBeenCalledWith({ where: { id: 5 } });
    });

    it('actualiza la imagen existente en vez de crear una nueva', async () => {
      prisma.imagen.findFirst.mockResolvedValue({ id: 5 });
      await service.update(1, { imagen: 'nueva.jpg' } as any);
      expect(prisma.imagen.update).toHaveBeenCalledWith({ where: { id: 5 }, data: { url: 'nueva.jpg' } });
      expect(prisma.imagen.create).not.toHaveBeenCalled();
    });

    it('crea la imagen si el producto no tenía ninguna', async () => {
      prisma.imagen.findFirst.mockResolvedValue(null);
      await service.update(1, { imagen: 'primera.jpg' } as any);
      expect(prisma.imagen.create).toHaveBeenCalled();
    });

    it('no toca la imagen si el campo no viene en el dto', async () => {
      await service.update(1, { nombre: 'Nuevo nombre' } as any);
      expect(prisma.imagen.findFirst).not.toHaveBeenCalled();
    });

    it('al reemplazar una imagen subida (propia), borra el archivo viejo del disco', async () => {
      prisma.imagen.findFirst.mockResolvedValue({ id: 5, url: 'http://localhost:3001/uploads/productos/viejo.webp' });
      await service.update(1, { imagen: 'http://localhost:3001/uploads/productos/nuevo.webp' } as any);
      expect(unlink).toHaveBeenCalledWith(expect.stringContaining('productos'));
      expect((unlink as jest.Mock).mock.calls[0][0]).toContain('viejo.webp');
    });

    it('no borra nada si la URL "nueva" es la misma que ya tenía (guardar sin cambiar la imagen)', async () => {
      prisma.imagen.findFirst.mockResolvedValue({ id: 5, url: 'http://localhost:3001/uploads/productos/igual.webp' });
      await service.update(1, { imagen: 'http://localhost:3001/uploads/productos/igual.webp' } as any);
      expect(unlink).not.toHaveBeenCalled();
    });

    it('no intenta borrar nada si la imagen anterior era una URL externa (de antes de este cambio)', async () => {
      prisma.imagen.findFirst.mockResolvedValue({ id: 5, url: 'https://ejemplo.com/foto-vieja.jpg' });
      await service.update(1, { imagen: 'http://localhost:3001/uploads/productos/nuevo.webp' } as any);
      expect(unlink).not.toHaveBeenCalled();
    });

    it('al quitar la imagen (string vacío), también borra el archivo si era propio', async () => {
      prisma.imagen.findFirst.mockResolvedValue({ id: 5, url: 'http://localhost:3001/uploads/productos/viejo.webp' });
      await service.update(1, { imagen: '' } as any);
      expect(unlink).toHaveBeenCalled();
    });
  });

  describe('uploadImage', () => {
    const buildFile = (overrides: Partial<Express.Multer.File> = {}) =>
      ({ mimetype: 'image/jpeg', buffer: Buffer.from('fake'), originalname: 'foto.jpg', ...overrides } as Express.Multer.File);

    it('rechaza si no llega ningún archivo', async () => {
      await expect(service.uploadImage(undefined)).rejects.toThrow(BadRequestException);
    });

    it('rechaza un tipo de archivo no soportado', async () => {
      await expect(service.uploadImage(buildFile({ mimetype: 'application/pdf' }))).rejects.toThrow(BadRequestException);
    });

    it('acepta jpg/png/webp/gif', async () => {
      for (const mimetype of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
        await expect(service.uploadImage(buildFile({ mimetype }))).resolves.toBeDefined();
      }
    });

    it('convierte la imagen a .webp y devuelve una URL bajo /uploads/productos/', async () => {
      const result = await service.uploadImage(buildFile());
      expect(sharp).toHaveBeenCalledWith(expect.any(Buffer));
      expect(result.url).toMatch(/\/uploads\/productos\/.+\.webp$/);
    });

    it('crea el directorio de destino si no existe todavía', async () => {
      (existsSync as jest.Mock).mockReturnValue(false);
      await service.uploadImage(buildFile());
      expect(mkdirSync).toHaveBeenCalledWith(expect.stringContaining('productos'), { recursive: true });
    });

    it('si sharp falla (archivo corrupto/no es una imagen real), devuelve un error claro', async () => {
      const sharpChain = { resize: jest.fn().mockReturnThis(), webp: jest.fn().mockReturnThis(), toFile: jest.fn().mockRejectedValue(new Error('bad input')) };
      sharp.mockReturnValue(sharpChain);
      await expect(service.uploadImage(buildFile())).rejects.toThrow(BadRequestException);
    });
  });

  describe('remove', () => {
    it('hace soft-delete (activo=false), nunca un delete físico', async () => {
      prisma.producto.findUnique.mockResolvedValue({ id: 1 });
      prisma.producto.update.mockResolvedValue({ id: 1, activo: false });

      await service.remove(1);

      expect(prisma.producto.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { activo: false } });
    });
  });

  describe('getPriceRange', () => {
    it('devuelve 0 cuando no hay productos (agregado null)', async () => {
      prisma.producto.aggregate.mockResolvedValue({ _max: { precioBase: null } });
      const result = await service.getPriceRange();
      expect(result).toEqual({ max: 0 });
    });

    it('devuelve el precio máximo como número', async () => {
      prisma.producto.aggregate.mockResolvedValue({ _max: { precioBase: '199.90' } });
      const result = await service.getPriceRange();
      expect(result).toEqual({ max: 199.9 });
    });
  });
});
