import { expect, test } from 'vitest';
import { loadConfig } from '../../src/config.js';

const oauth = { IIQ_BASE_URL: 'http://localhost:8080/identityiq/', IIQ_OAUTH_CLIENT_ID: 'c', IIQ_OAUTH_CLIENT_SECRET: 's3cret-value' };
const basic = { IIQ_BASE_URL: 'http://localhost:8080/identityiq', IIQ_AUTH_MODE: 'basic', IIQ_BASIC_USER: 'u', IIQ_BASIC_PASSWORD: 'p' };

test('defaults to OAuth on loopback and trims the base URL', () => {
  expect(loadConfig(oauth)).toMatchObject({ IIQ_AUTH_MODE: 'oauth', GATEWAY_HOST: '127.0.0.1', IIQ_BASE_URL: 'http://localhost:8080/identityiq' });
});
test('requires OAuth credentials, treating empty values as missing', () => {
  expect(() => loadConfig({ ...oauth, IIQ_OAUTH_CLIENT_SECRET: '' })).toThrow(/IIQ_OAUTH_CLIENT_SECRET/);
});
test('allows Basic only when IIQ is local', () => {
  expect(loadConfig(basic).IIQ_AUTH_MODE).toBe('basic');
  expect(() => loadConfig({ ...basic, IIQ_BASE_URL: 'https://iiq.example.com/identityiq' })).toThrow(/basic is only allowed/);
});
test('refuses plain http to a remote IIQ', () => {
  expect(() => loadConfig({ ...oauth, IIQ_BASE_URL: 'http://iiq.example.com/identityiq' })).toThrow(/https/);
});
test('refuses to listen on the network', () => {
  expect(() => loadConfig({ ...oauth, GATEWAY_HOST: '0.0.0.0' })).toThrow(/loopback/);
});
test('error messages do not contain secret values', () => {
  try {
    loadConfig({ ...oauth, GATEWAY_HOST: '0.0.0.0' });
  } catch (e) {
    expect(String(e)).not.toContain('s3cret-value');
  }
});
test('diagnostics is optional, but a user needs a password', () => {
  expect(loadConfig({ ...oauth, IIQ_DIAG_USER: '' }).IIQ_DIAG_USER).toBeUndefined();
  expect(() => loadConfig({ ...oauth, IIQ_DIAG_USER: 'svc_mcp_diag' })).toThrow(/IIQ_DIAG_PASSWORD/);
});
