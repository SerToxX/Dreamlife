const preferenceCreate = jest.fn();
const paymentGet = jest.fn();
const paymentSearch = jest.fn();

jest.mock('mercadopago', () => ({
  MercadoPagoConfig: jest.fn(),
  Preference: jest.fn().mockImplementation(() => ({ create: preferenceCreate })),
  Payment: jest.fn().mockImplementation(() => ({ get: paymentGet, search: paymentSearch })),
}));

import { MercadoPagoService } from './mercadopago.service';

describe('MercadoPagoService', () => {
  let service: MercadoPagoService;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.MP_ACCESS_TOKEN = 'TEST-token';
    delete process.env.FRONTEND_URL;
    delete process.env.API_PUBLIC_URL;
    service = new MercadoPagoService();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('onModuleInit', () => {
    it('lanza error claro si MP_ACCESS_TOKEN no está configurado, en vez de fallar luego con un 401 de MP', () => {
      delete process.env.MP_ACCESS_TOKEN;
      expect(() => service.onModuleInit()).toThrow('MP_ACCESS_TOKEN no está configurado');
    });

    it('inicializa payment y preference cuando el token sí está configurado', () => {
      expect(() => service.onModuleInit()).not.toThrow();
    });
  });

  describe('crearPreferencia', () => {
    beforeEach(() => service.onModuleInit());

    it('nunca confía en el monto del navegador: usa el que recibe como parámetro, calculado en el servidor', async () => {
      preferenceCreate.mockResolvedValue({ init_point: 'https://mp/init' });
      await service.crearPreferencia(199.9, '42');
      const body = preferenceCreate.mock.calls[0][0].body;
      expect(body.items[0].unit_price).toBe(199.9);
      expect(body.external_reference).toBe('42');
    });

    it('usa localhost:3000 como base por defecto si no hay FRONTEND_URL', async () => {
      preferenceCreate.mockResolvedValue({});
      await service.crearPreferencia(100, '1');
      const body = preferenceCreate.mock.calls[0][0].body;
      expect(body.back_urls.success).toContain('http://localhost:3000');
    });

    it('no manda auto_return cuando la URL pública es localhost (MP lo rechazaría)', async () => {
      process.env.FRONTEND_URL = 'https://localhost:3000';
      preferenceCreate.mockResolvedValue({});
      await service.crearPreferencia(100, '1');
      const body = preferenceCreate.mock.calls[0][0].body;
      expect(body).not.toHaveProperty('auto_return');
    });

    it('sí manda auto_return=approved cuando la URL pública es https real (no localhost)', async () => {
      process.env.FRONTEND_URL = 'https://dreamlifeperu.com';
      preferenceCreate.mockResolvedValue({});
      await service.crearPreferencia(100, '1');
      const body = preferenceCreate.mock.calls[0][0].body;
      expect(body.auto_return).toBe('approved');
    });

    it('omite notification_url si no hay API_PUBLIC_URL configurada', async () => {
      preferenceCreate.mockResolvedValue({});
      await service.crearPreferencia(100, '1');
      const body = preferenceCreate.mock.calls[0][0].body;
      expect(body.notification_url).toBeUndefined();
    });

    it('arma notification_url a partir de API_PUBLIC_URL cuando está configurada', async () => {
      process.env.API_PUBLIC_URL = 'https://api.dreamlifeperu.com';
      preferenceCreate.mockResolvedValue({});
      await service.crearPreferencia(100, '1');
      const body = preferenceCreate.mock.calls[0][0].body;
      expect(body.notification_url).toBe('https://api.dreamlifeperu.com/payments/mercadopago/webhook');
    });
  });

  describe('obtenerPago / buscarPagoPorReferencia', () => {
    beforeEach(() => service.onModuleInit());

    it('obtenerPago delega en payment.get por id', async () => {
      paymentGet.mockResolvedValue({ id: 'pay-1', status: 'approved' });
      const result = await service.obtenerPago('pay-1');
      expect(paymentGet).toHaveBeenCalledWith({ id: 'pay-1' });
      expect(result).toEqual({ id: 'pay-1', status: 'approved' });
    });

    it('buscarPagoPorReferencia devuelve null si Mercado Pago no tiene ningún resultado todavía', async () => {
      paymentSearch.mockResolvedValue({ results: [] });
      const result = await service.buscarPagoPorReferencia('42');
      expect(result).toBeNull();
    });

    it('buscarPagoPorReferencia devuelve el más reciente (ordenado desc) cuando hay resultados', async () => {
      paymentSearch.mockResolvedValue({ results: [{ id: 'pay-nuevo' }, { id: 'pay-viejo' }] });
      const result = await service.buscarPagoPorReferencia('42');
      expect(result).toEqual({ id: 'pay-nuevo' });
      expect(paymentSearch).toHaveBeenCalledWith(
        expect.objectContaining({ options: expect.objectContaining({ external_reference: '42', sort: 'date_created', criteria: 'desc' }) }),
      );
    });
  });
});
