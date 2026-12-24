import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';

describe('HTTP security hardening & route protection', () => {
  it('exposes /health with security headers and X-Request-Id', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('blocks unauthenticated cron endpoints', async () => {
    for (const path of [
      '/internal/cron/tick',
      '/internal/cron/expire-holds',
      '/internal/cron/send-reminders',
      '/internal/cron/retry-notifications',
    ]) {
      const noHeader = await request(app).post(path);
      expect(noHeader.status).toBe(401);

      const badHeader = await request(app)
        .post(path)
        .set('x-cron-secret', 'wrong-secret-value');
      expect(badHeader.status).toBe(401);
    }
  });

  it('rejects old hardcoded superadmin key header', async () => {
    const res = await request(app)
      .get('/superadmin/overview')
      .set('x-superadmin-key', 'superadmin123');
    expect(res.status).toBe(401);
  });

  it('rejects unauthenticated access to patient, doctor, and admin routes', async () => {
    expect((await request(app).get('/patients/my-appointments')).status).toBe(401);
    expect((await request(app).get('/doctors/appointments')).status).toBe(401);
    expect((await request(app).get('/admin/doctors')).status).toBe(401);
    expect((await request(app).get('/analytics/summary')).status).toBe(401);
    expect((await request(app).get('/auth/me')).status).toBe(401);
  });

  it('removes admin doctor impersonation token endpoint', async () => {
    const res = await request(app)
      .post('/admin/doctors/token')
      .send({ email: 'doctor@clinic.com' });
    // Either 401 (blocked by router.use(authenticate)) or 404 — never 200.
    expect([401, 404]).toContain(res.status);
  });

  it('rejects weak passwords on /auth/register', async () => {
    const res = await request(app).post('/auth/register').send({
      name: 'Weak User',
      email: 'weak@example.com',
      password: '123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
  });

  it('rejects malformed JSON bodies cleanly', async () => {
    const res = await request(app)
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{ bad json');
    expect(res.status).toBe(400);
  });

  it('denies disallowed CORS origins', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example.com');
    expect(res.status).toBe(403);
  });
});
