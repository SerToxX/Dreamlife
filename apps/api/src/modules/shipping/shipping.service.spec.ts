import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ShippingService } from './shipping.service';

describe('ShippingService', () => {
  let service: ShippingService;
  let prisma: any;
  let gateway: any;

  beforeEach(() => {
    prisma = {
      zonaEnvio: { count: jest.fn(), createMany: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
      envio: { count: jest.fn() },
    };
    gateway = { emitSync: jest.fn(), emitPublicSync: jest.fn() };
    service = new ShippingService(prisma, gateway);
  });

  describe('onModuleInit (seed)', () => {
    it('siembra las 8 zonas por defecto cuando la tabla está vacía', async () => {
      prisma.zonaEnvio.count.mockResolvedValue(0);
      await service.onModuleInit();
      expect(prisma.zonaEnvio.createMany).toHaveBeenCalled();
      expect(prisma.zonaEnvio.createMany.mock.calls[0][0].data).toHaveLength(8);
    });

    it('no vuelve a sembrar si ya existen zonas (evita duplicarlas en cada reinicio)', async () => {
      prisma.zonaEnvio.count.mockResolvedValue(3);
      await service.onModuleInit();
      expect(prisma.zonaEnvio.createMany).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('rechaza un tipo que no sea LIMA ni PROVINCIA', async () => {
      await expect(service.create({ tipo: 'MARTE', nombre: 'X', precio: 10 } as any)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza sin nombre', async () => {
      await expect(service.create({ tipo: 'LIMA', nombre: '  ', precio: 10 } as any)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza precio negativo', async () => {
      await expect(service.create({ tipo: 'LIMA', nombre: 'X', precio: -5 } as any)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('acepta precio 0 (zona gratuita)', async () => {
      prisma.zonaEnvio.create.mockResolvedValue({ id: 1 });
      await expect(service.create({ tipo: 'LIMA', nombre: 'Gratis', precio: 0 } as any)).resolves.toBeDefined();
    });

    it('recorta espacios del nombre y la cobertura', async () => {
      prisma.zonaEnvio.create.mockResolvedValue({ id: 1 });
      await service.create({ tipo: 'LIMA', nombre: '  Zona X  ', cobertura: '  Distrito Y  ', precio: 10 } as any);
      expect(prisma.zonaEnvio.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ nombre: 'Zona X', cobertura: 'Distrito Y' }) }),
      );
    });
  });

  describe('update', () => {
    it('lanza NotFoundException si la zona no existe', async () => {
      prisma.zonaEnvio.findUnique.mockResolvedValue(null);
      await expect(service.update(1, { nombre: 'X' })).rejects.toThrow(NotFoundException);
    });

    it('con partial=true no exige todos los campos, solo valida los que vienen', async () => {
      prisma.zonaEnvio.findUnique.mockResolvedValue({ id: 1 });
      prisma.zonaEnvio.update.mockResolvedValue({ id: 1 });
      await expect(service.update(1, { activo: false })).resolves.toBeDefined();
    });

    it('rechaza un precio negativo aunque sea una actualización parcial', async () => {
      prisma.zonaEnvio.findUnique.mockResolvedValue({ id: 1 });
      await expect(service.update(1, { precio: -1 })).rejects.toThrow(BadRequestException);
    });
  });

  describe('remove', () => {
    it('lanza NotFoundException si la zona no existe', async () => {
      prisma.zonaEnvio.findUnique.mockResolvedValue(null);
      await expect(service.remove(1)).rejects.toThrow(NotFoundException);
    });

    it('desactiva (no borra) la zona si tiene envíos históricos asociados', async () => {
      prisma.zonaEnvio.findUnique.mockResolvedValue({ id: 1 });
      prisma.envio.count.mockResolvedValue(5);
      prisma.zonaEnvio.update.mockResolvedValue({ id: 1, activo: false });

      await service.remove(1);

      expect(prisma.zonaEnvio.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { activo: false } });
      expect(prisma.zonaEnvio.delete).not.toHaveBeenCalled();
    });

    it('borra de verdad la zona si nunca se usó en ningún envío', async () => {
      prisma.zonaEnvio.findUnique.mockResolvedValue({ id: 1 });
      prisma.envio.count.mockResolvedValue(0);
      prisma.zonaEnvio.delete.mockResolvedValue({ id: 1 });

      await service.remove(1);

      expect(prisma.zonaEnvio.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    });
  });
});
