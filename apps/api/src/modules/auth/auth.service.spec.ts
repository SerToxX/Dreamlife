import { UnauthorizedException, ConflictException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';

jest.mock('bcryptjs');

describe('AuthService', () => {
  let service: AuthService;
  let prisma: any;
  let jwt: any;
  let twoFactor: any;

  beforeEach(() => {
    prisma = {
      usuario: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
      cliente: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), create: jest.fn(), update: jest.fn() },
      refreshToken: { create: jest.fn(), findUnique: jest.fn() },
      clienteRefreshToken: { create: jest.fn(), findUnique: jest.fn() },
    };
    jwt = {
      sign: jest.fn().mockReturnValue('signed-token'),
      verify: jest.fn(),
      decode: jest.fn().mockReturnValue({ exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60 }),
    };
    twoFactor = {
      isDeviceTrusted: jest.fn().mockResolvedValue(false),
      createChallenge: jest.fn().mockResolvedValue('challenge-id'),
      verifyChallenge: jest.fn(),
      trustDevice: jest.fn(),
    };
    service = new AuthService(prisma, jwt, twoFactor);
    jest.clearAllMocks();
    (bcrypt.compare as jest.Mock).mockReset();
    (bcrypt.hash as jest.Mock).mockReset();
  });

  describe('loginCliente', () => {
    it('rechaza cuando el cliente no existe', async () => {
      prisma.cliente.findUnique.mockResolvedValue(null);
      await expect(service.loginCliente({ correo: 'x@x.com', contrasena: 'y' } as any)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rechaza cuando el cliente está inactivo', async () => {
      prisma.cliente.findUnique.mockResolvedValue({ id: 1, activo: false, contrasena: 'hash' });
      await expect(service.loginCliente({ correo: 'x@x.com', contrasena: 'y' } as any)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rechaza cuando la contraseña no coincide', async () => {
      prisma.cliente.findUnique.mockResolvedValue({ id: 1, activo: true, contrasena: 'hash', twoFactorEnabled: false });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      await expect(service.loginCliente({ correo: 'x@x.com', contrasena: 'bad' } as any)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('devuelve tokens cuando las credenciales son válidas y no tiene 2FA', async () => {
      prisma.cliente.findUnique.mockResolvedValue({
        id: 1,
        correo: 'x@x.com',
        activo: true,
        contrasena: 'hash',
        twoFactorEnabled: false,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      prisma.clienteRefreshToken.create.mockResolvedValue({});

      const result = await service.loginCliente({ correo: 'x@x.com', contrasena: 'ok' } as any);

      expect(result).toHaveProperty('accessToken', 'signed-token');
      expect(result).toHaveProperty('tipo', 'cliente');
      expect(prisma.clienteRefreshToken.create).toHaveBeenCalled();
    });

    it('devuelve requires2FA en vez de tokens cuando el dispositivo no es de confianza', async () => {
      prisma.cliente.findUnique.mockResolvedValue({
        id: 1,
        correo: 'x@x.com',
        nombre: 'Test',
        activo: true,
        contrasena: 'hash',
        twoFactorEnabled: true,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      twoFactor.isDeviceTrusted.mockResolvedValue(false);

      const result = await service.loginCliente({ correo: 'x@x.com', contrasena: 'ok' } as any);

      expect(result).toEqual({ requires2FA: true, challengeId: 'challenge-id' });
      expect(prisma.clienteRefreshToken.create).not.toHaveBeenCalled();
    });

    it('salta el desafío 2FA cuando el dispositivo ya es de confianza', async () => {
      prisma.cliente.findUnique.mockResolvedValue({
        id: 1,
        correo: 'x@x.com',
        activo: true,
        contrasena: 'hash',
        twoFactorEnabled: true,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      twoFactor.isDeviceTrusted.mockResolvedValue(true);
      prisma.clienteRefreshToken.create.mockResolvedValue({});

      const result = await service.loginCliente({ correo: 'x@x.com', contrasena: 'ok', deviceToken: 'trusted' } as any);

      expect(result).toHaveProperty('accessToken');
      expect(twoFactor.createChallenge).not.toHaveBeenCalled();
    });
  });

  describe('loginUsuario', () => {
    it('nunca devuelve el hash de la contraseña dentro del payload del token', async () => {
      prisma.usuario.findUnique.mockResolvedValue({
        id: 5,
        correo: 'admin@x.com',
        contrasena: 'hash',
        activo: true,
        twoFactorEnabled: false,
        rol: { nombre: 'ADMIN' },
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      prisma.refreshToken.create.mockResolvedValue({});

      await service.loginUsuario({ correo: 'admin@x.com', contrasena: 'ok' } as any);

      const signedPayload = jwt.sign.mock.calls[0][0];
      expect(signedPayload).not.toHaveProperty('contrasena');
    });
  });

  describe('registerCliente', () => {
    it('rechaza con ConflictException si el correo ya existe', async () => {
      prisma.cliente.findUnique.mockResolvedValue({ id: 1 });
      await expect(
        service.registerCliente({ correo: 'dup@x.com', nombre: 'Test', contrasena: '123456' } as any),
      ).rejects.toThrow(ConflictException);
    });

    it('rechaza con ConflictException si el DNI ya existe', async () => {
      prisma.cliente.findUnique
        .mockResolvedValueOnce(null) // correo libre
        .mockResolvedValueOnce({ id: 2 }); // dni ocupado
      await expect(
        service.registerCliente({ correo: 'nuevo@x.com', nombre: 'Test', contrasena: '123456', dni: '12345678' } as any),
      ).rejects.toThrow(ConflictException);
    });

    it('crea el cliente, nunca devuelve el hash y arma el desafío de verificación', async () => {
      prisma.cliente.findUnique.mockResolvedValue(null);
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-pw');
      prisma.cliente.create.mockResolvedValue({
        id: 9,
        nombre: 'Test',
        correo: 'nuevo@x.com',
        contrasena: 'hashed-pw',
      });

      const result = await service.registerCliente({
        correo: 'nuevo@x.com',
        nombre: 'Test',
        contrasena: '123456',
      } as any);

      expect(result).not.toHaveProperty('contrasena');
      expect(result.verifyChallengeId).toBe('challenge-id');
      expect(twoFactor.createChallenge).toHaveBeenCalledWith('cliente', 9, 'nuevo@x.com', 'Test', 'register');
    });

    it('guarda el DNI como null (no string vacío) cuando no se envía', async () => {
      prisma.cliente.findUnique.mockResolvedValue(null);
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-pw');
      prisma.cliente.create.mockResolvedValue({ id: 9, correo: 'nuevo@x.com' });

      await service.registerCliente({ correo: 'nuevo@x.com', nombre: 'Test', contrasena: '123456' } as any);

      expect(prisma.cliente.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ dni: null }) }),
      );
    });
  });

  describe('verifyEmail', () => {
    it('marca emailVerified cuando el código es válido y el tipo es cliente', async () => {
      twoFactor.verifyChallenge.mockResolvedValue({ userType: 'cliente', userId: 3 });
      prisma.cliente.update.mockResolvedValue({});

      const result = await service.verifyEmail('challenge-id', '123456');

      expect(result).toEqual({ verified: true });
      expect(prisma.cliente.update).toHaveBeenCalledWith({ where: { id: 3 }, data: { emailVerified: true } });
    });

    it('rechaza si el challenge pertenece a un usuario interno, no a un cliente', async () => {
      twoFactor.verifyChallenge.mockResolvedValue({ userType: 'usuario', userId: 3 });
      await expect(service.verifyEmail('challenge-id', '123456')).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('refreshToken', () => {
    it('rechaza cuando el refresh token no existe en la BD (revocado)', async () => {
      jwt.verify.mockReturnValue({ sub: 1, type: 'usuario', exp: 1, iat: 1 });
      prisma.refreshToken.findUnique.mockResolvedValue(null);
      await expect(service.refreshToken('bad-token')).rejects.toThrow(UnauthorizedException);
    });

    it('rechaza cuando el refresh token ya venció', async () => {
      jwt.verify.mockReturnValue({ sub: 1, type: 'usuario' });
      prisma.refreshToken.findUnique.mockResolvedValue({ expiresAt: new Date(Date.now() - 1000) });
      await expect(service.refreshToken('expired-token')).rejects.toThrow(UnauthorizedException);
    });

    it('emite tokens nuevos cuando el refresh token de cliente es válido', async () => {
      jwt.verify.mockReturnValue({ sub: 7, type: 'cliente' });
      prisma.clienteRefreshToken.findUnique.mockResolvedValue({ expiresAt: new Date(Date.now() + 100000) });
      prisma.clienteRefreshToken.create.mockResolvedValue({});

      const result = await service.refreshToken('valid-token');

      expect(result).toHaveProperty('accessToken');
      expect(result.tipo).toBe('cliente');
    });
  });

  describe('logout', () => {
    it('intenta borrar el refresh token de ambas tablas sin reventar si una falla', async () => {
      prisma.refreshToken.deleteMany = jest.fn().mockRejectedValue(new Error('no existe'));
      prisma.clienteRefreshToken.deleteMany = jest.fn().mockResolvedValue({ count: 1 });

      const result = await service.logout('some-token');

      expect(result).toEqual({ message: 'Sesión cerrada' });
    });
  });
});
