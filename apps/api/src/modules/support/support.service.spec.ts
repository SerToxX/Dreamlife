import { BadRequestException } from '@nestjs/common';
import { SupportService } from './support.service';

const validReclamo = () => ({
  nombre: 'Juan Perez',
  documento: '12345678',
  correo: 'juan@x.com',
  direccion: 'Av. Siempre Viva 123',
  descripcion: 'El producto llegó dañado',
  pedido: 'Reembolso total',
});

describe('SupportService', () => {
  let service: SupportService;
  let prisma: any;
  let mail: any;
  let pdf: any;

  beforeEach(() => {
    prisma = {
      reclamacion: { create: jest.fn(), update: jest.fn().mockResolvedValue({}), findMany: jest.fn(), findUnique: jest.fn() },
      contacto: { create: jest.fn(), update: jest.fn().mockResolvedValue({}), findMany: jest.fn(), findUnique: jest.fn() },
    };
    mail = { sendReclamacionNotification: jest.fn(), sendReclamacionConstancia: jest.fn(), sendContactoNotification: jest.fn(), sendContactoConstancia: jest.fn() };
    pdf = { generateReclamacionPdf: jest.fn().mockResolvedValue(Buffer.from('pdf')), generateContactoPdf: jest.fn().mockResolvedValue(Buffer.from('pdf')) };
    service = new SupportService(prisma, mail, pdf);
  });

  describe('createReclamacion — validaciones legales (Ley 29571)', () => {
    it('rechaza sin nombre', async () => {
      await expect(service.createReclamacion({ ...validReclamo(), nombre: '' })).rejects.toThrow(BadRequestException);
    });

    it('rechaza sin documento de identidad', async () => {
      await expect(service.createReclamacion({ ...validReclamo(), documento: '' })).rejects.toThrow(BadRequestException);
    });

    it('rechaza correo con formato inválido', async () => {
      await expect(service.createReclamacion({ ...validReclamo(), correo: 'no-es-correo' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza sin domicilio', async () => {
      await expect(service.createReclamacion({ ...validReclamo(), direccion: '' })).rejects.toThrow(BadRequestException);
    });

    it('rechaza sin detalle de los hechos', async () => {
      await expect(service.createReclamacion({ ...validReclamo(), descripcion: '' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza sin el pedido del consumidor', async () => {
      await expect(service.createReclamacion({ ...validReclamo(), pedido: '' })).rejects.toThrow(BadRequestException);
    });

    it('rechaza menor de edad sin nombre del apoderado', async () => {
      await expect(
        service.createReclamacion({ ...validReclamo(), menorEdad: true }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza DNI que no tenga exactamente 8 dígitos', async () => {
      await expect(service.createReclamacion({ ...validReclamo(), documento: '123' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza RUC que no tenga exactamente 11 dígitos', async () => {
      await expect(
        service.createReclamacion({ ...validReclamo(), tipoDocumento: 'RUC', documento: '123' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('no valida longitud para Carné de Extranjería (puede traer letras)', async () => {
      prisma.reclamacion.create.mockResolvedValue({ id: 1, tipo: 'RECLAMO', createdAt: new Date() });
      await expect(
        service.createReclamacion({ ...validReclamo(), tipoDocumento: 'CE', documento: 'ABC123' }),
      ).resolves.toBeDefined();
    });

    it('rechaza teléfono con letras', async () => {
      await expect(
        service.createReclamacion({ ...validReclamo(), telefono: 'no-es-numero' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('crea el reclamo, arma el código con el tipo y el id con padding de 6 dígitos', async () => {
      prisma.reclamacion.create.mockResolvedValue({ id: 7, tipo: 'RECLAMO', createdAt: new Date() });
      const result = await service.createReclamacion(validReclamo());
      expect(result.codigo).toBe('RECLAMO-000007');
    });

    it('normaliza "tipo" a RECLAMO salvo que se envíe explícitamente QUEJA', async () => {
      prisma.reclamacion.create.mockResolvedValue({ id: 1, tipo: 'QUEJA', createdAt: new Date() });
      await service.createReclamacion({ ...validReclamo(), tipo: 'QUEJA' });
      expect(prisma.reclamacion.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ tipo: 'QUEJA' }) }),
      );
    });

    it('si falla el envío de la constancia legal, lo loguea en vez de dejar una promesa sin manejar', async () => {
      prisma.reclamacion.create.mockResolvedValue({ id: 9, tipo: 'RECLAMO', createdAt: new Date() });
      mail.sendReclamacionConstancia.mockRejectedValue(new Error('SMTP caído'));
      const logSpy = jest.spyOn((service as any).logger, 'error').mockImplementation(() => {});

      await service.createReclamacion(validReclamo());
      await new Promise((r) => setImmediate(r)); // deja correr el .then/.catch en segundo plano

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('9'));
    });
  });

  describe('listReclamaciones', () => {
    it('nunca trae el campo pdf en la lista (puede pesar mucho)', async () => {
      await service.listReclamaciones();
      const select = prisma.reclamacion.findMany.mock.calls[0][0].select;
      expect(select).not.toHaveProperty('pdf');
    });
  });

  describe('getReclamacionPdf', () => {
    it('devuelve null si el reclamo no tiene PDF generado todavía', async () => {
      prisma.reclamacion.findUnique.mockResolvedValue({ pdf: null });
      const result = await service.getReclamacionPdf(1);
      expect(result).toBeNull();
    });

    it('devuelve el buffer y un filename con el id con padding', async () => {
      prisma.reclamacion.findUnique.mockResolvedValue({ pdf: Buffer.from('x') });
      const result = await service.getReclamacionPdf(42);
      expect(result?.filename).toBe('reclamo-000042.pdf');
    });
  });

  describe('createContacto — validaciones', () => {
    it('rechaza sin nombre', async () => {
      await expect(service.createContacto({ correo: 'x@x.com', mensaje: 'hola' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza correo con formato inválido', async () => {
      await expect(service.createContacto({ nombre: 'X', correo: 'malformado', mensaje: 'hola' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza sin mensaje', async () => {
      await expect(service.createContacto({ nombre: 'X', correo: 'x@x.com' })).rejects.toThrow(BadRequestException);
    });

    it('arma el código con prefijo CONTACTO', async () => {
      prisma.contacto.create.mockResolvedValue({ id: 3, createdAt: new Date() });
      const result = await service.createContacto({ nombre: 'X', correo: 'x@x.com', mensaje: 'hola' });
      expect(result.codigo).toBe('CONTACTO-000003');
    });
  });

  describe('backfillPdfs', () => {
    it('solo procesa los que tienen pdf=null y cuenta cuántos generó', async () => {
      prisma.reclamacion.findMany.mockResolvedValue([{ id: 1, tipo: 'RECLAMO', createdAt: new Date() }]);
      prisma.contacto.findMany.mockResolvedValue([{ id: 2, createdAt: new Date() }]);

      const result = await service.backfillPdfs();

      expect(prisma.reclamacion.findMany).toHaveBeenCalledWith({ where: { pdf: null } });
      expect(result).toEqual({ generados: 2, reclamos: 1, contactos: 1 });
    });
  });
});
