import { SettingsService } from './settings.service';

describe('SettingsService', () => {
  let service: SettingsService;
  let prisma: any;

  beforeEach(() => {
    prisma = { configuracionSistema: { findUnique: jest.fn(), upsert: jest.fn() } };
    service = new SettingsService(prisma);
  });

  describe('getMaintenance', () => {
    it('devuelve activo=false y mensaje=null si nunca se configuró nada', async () => {
      prisma.configuracionSistema.findUnique.mockResolvedValue(null);
      const result = await service.getMaintenance();
      expect(result).toEqual({ activo: false, mensaje: null });
    });

    it('devuelve el estado guardado cuando existe configuración', async () => {
      prisma.configuracionSistema.findUnique.mockResolvedValue({ mantenimientoActivo: true, mantenimientoMensaje: 'Vuelve pronto' });
      const result = await service.getMaintenance();
      expect(result).toEqual({ activo: true, mensaje: 'Vuelve pronto' });
    });
  });

  describe('setMaintenance', () => {
    it('crea la fila con id fijo=1 si todavía no existe (upsert)', async () => {
      prisma.configuracionSistema.upsert.mockResolvedValue({ mantenimientoActivo: true, mantenimientoMensaje: 'En mantenimiento' });
      await service.setMaintenance(true, 'En mantenimiento');
      expect(prisma.configuracionSistema.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 1 }, create: expect.objectContaining({ id: 1 }) }),
      );
    });

    it('guarda mensaje null cuando no se envía ninguno', async () => {
      prisma.configuracionSistema.upsert.mockResolvedValue({ mantenimientoActivo: false, mantenimientoMensaje: null });
      await service.setMaintenance(false);
      expect(prisma.configuracionSistema.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ update: { mantenimientoActivo: false, mantenimientoMensaje: null } }),
      );
    });
  });
});
