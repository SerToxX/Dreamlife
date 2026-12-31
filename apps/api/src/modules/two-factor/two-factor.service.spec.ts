import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { TwoFactorService } from './two-factor.service';

jest.mock('bcryptjs');

describe('TwoFactorService', () => {
  let service: TwoFactorService;
  let prisma: any;
  let delivery: any;

  beforeEach(() => {
    prisma = {
      twoFactorChallenge: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
      trustedDevice: { findUnique: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
      cliente: { update: jest.fn() },
      usuario: { update: jest.fn() },
    };
    delivery = { deliver: jest.fn().mockResolvedValue(undefined) };
    service = new TwoFactorService(prisma, delivery);
    jest.clearAllMocks();
    (bcrypt.hash as jest.Mock).mockReset();
    (bcrypt.compare as jest.Mock).mockReset();
  });

  describe('createChallenge', () => {
    it('crea el challenge, lo manda por correo y devuelve su id', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      prisma.twoFactorChallenge.create.mockResolvedValue({ id: 'ch-1' });

      const id = await service.createChallenge('cliente', 1, 'x@x.com', 'Test', 'login');

      expect(id).toBe('ch-1');
      expect(delivery.deliver).toHaveBeenCalledWith('x@x.com', 'Test', expect.any(String), 'login');
    });

    it('genera un código de 6 dígitos (con ceros a la izquierda si hace falta)', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      prisma.twoFactorChallenge.create.mockResolvedValue({ id: 'ch-1' });

      await service.createChallenge('cliente', 1, 'x@x.com', 'Test', 'login');

      const code = delivery.deliver.mock.calls[0][2];
      expect(code).toMatch(/^\d{6}$/);
    });
  });

  describe('verifyChallenge', () => {
    const invalid = () => new UnauthorizedException('Código inválido o vencido');

    it('rechaza si el challenge no existe', async () => {
      prisma.twoFactorChallenge.findUnique.mockResolvedValue(null);
      await expect(service.verifyChallenge('nope', '123456', 'login')).rejects.toThrow(invalid());
    });

    it('rechaza si el propósito no coincide (ej. challenge de registro usado para login)', async () => {
      prisma.twoFactorChallenge.findUnique.mockResolvedValue({
        id: 'ch-1', purpose: 'register', consumedAt: null, expiresAt: new Date(Date.now() + 10000), attempts: 0,
      });
      await expect(service.verifyChallenge('ch-1', '123456', 'login')).rejects.toThrow(invalid());
    });

    it('rechaza si el challenge ya fue consumido', async () => {
      prisma.twoFactorChallenge.findUnique.mockResolvedValue({
        id: 'ch-1', purpose: 'login', consumedAt: new Date(), expiresAt: new Date(Date.now() + 10000), attempts: 0,
      });
      await expect(service.verifyChallenge('ch-1', '123456', 'login')).rejects.toThrow(invalid());
    });

    it('rechaza si el challenge ya venció', async () => {
      prisma.twoFactorChallenge.findUnique.mockResolvedValue({
        id: 'ch-1', purpose: 'login', consumedAt: null, expiresAt: new Date(Date.now() - 1000), attempts: 0,
      });
      await expect(service.verifyChallenge('ch-1', '123456', 'login')).rejects.toThrow(invalid());
    });

    it('rechaza si ya se superó el máximo de intentos', async () => {
      prisma.twoFactorChallenge.findUnique.mockResolvedValue({
        id: 'ch-1', purpose: 'login', consumedAt: null, expiresAt: new Date(Date.now() + 10000), attempts: 5,
      });
      await expect(service.verifyChallenge('ch-1', '123456', 'login')).rejects.toThrow(invalid());
    });

    it('incrementa los intentos y rechaza si el código no coincide', async () => {
      prisma.twoFactorChallenge.findUnique.mockResolvedValue({
        id: 'ch-1', purpose: 'login', consumedAt: null, expiresAt: new Date(Date.now() + 10000), attempts: 1, codeHash: 'h',
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.verifyChallenge('ch-1', '000000', 'login')).rejects.toThrow(invalid());

      expect(prisma.twoFactorChallenge.update).toHaveBeenCalledWith({
        where: { id: 'ch-1' }, data: { attempts: { increment: 1 } },
      });
    });

    it('marca el challenge como consumido y devuelve userType/userId cuando el código es correcto', async () => {
      prisma.twoFactorChallenge.findUnique.mockResolvedValue({
        id: 'ch-1', purpose: 'login', consumedAt: null, expiresAt: new Date(Date.now() + 10000), attempts: 0, codeHash: 'h', userType: 'cliente', userId: 7,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const result = await service.verifyChallenge('ch-1', '123456', 'login');

      expect(result).toEqual({ userType: 'cliente', userId: 7 });
      expect(prisma.twoFactorChallenge.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'ch-1' } }),
      );
    });
  });

  describe('isDeviceTrusted', () => {
    it('devuelve false si no mandan deviceToken', async () => {
      expect(await service.isDeviceTrusted('cliente', 1, undefined)).toBe(false);
      expect(prisma.trustedDevice.findUnique).not.toHaveBeenCalled();
    });

    it('devuelve false si el token no corresponde al mismo usuario', async () => {
      prisma.trustedDevice.findUnique.mockResolvedValue({ userType: 'cliente', userId: 999, expiresAt: new Date(Date.now() + 10000) });
      expect(await service.isDeviceTrusted('cliente', 1, 'tok')).toBe(false);
    });

    it('devuelve false si el device ya venció', async () => {
      prisma.trustedDevice.findUnique.mockResolvedValue({ userType: 'cliente', userId: 1, expiresAt: new Date(Date.now() - 1000) });
      expect(await service.isDeviceTrusted('cliente', 1, 'tok')).toBe(false);
    });

    it('devuelve true cuando el device coincide en tipo, usuario y sigue vigente', async () => {
      prisma.trustedDevice.findUnique.mockResolvedValue({ userType: 'cliente', userId: 1, expiresAt: new Date(Date.now() + 10000) });
      expect(await service.isDeviceTrusted('cliente', 1, 'tok')).toBe(true);
    });
  });

  describe('setEnabled', () => {
    it('revoca todos los dispositivos de confianza al desactivar 2FA', async () => {
      await service.setEnabled('cliente', 1, false);
      expect(prisma.cliente.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { twoFactorEnabled: false } });
      expect(prisma.trustedDevice.deleteMany).toHaveBeenCalledWith({ where: { userType: 'cliente', userId: 1 } });
    });

    it('no toca los dispositivos de confianza al activar 2FA', async () => {
      await service.setEnabled('usuario', 2, true);
      expect(prisma.usuario.update).toHaveBeenCalledWith({ where: { id: 2 }, data: { twoFactorEnabled: true } });
      expect(prisma.trustedDevice.deleteMany).not.toHaveBeenCalled();
    });
  });
});
