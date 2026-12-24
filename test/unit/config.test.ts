import { expect, test } from 'vitest';
import { loadBrokerConfig, loadGatewayConfig } from '../../src/config.js';

const oauth = { IIQ_BASE_URL: 'http://localhost:8080/identityiq/', IIQ_OAUTH_CLIENT_ID: 'c', IIQ_OAUTH_CLIENT_SECRET: 's3cret-value' };
const basic = { IIQ_BASE_URL: 'http://localhost:8080/identityiq', IIQ_AUTH_MODE: 'basic', IIQ_BASIC_USER: 'u', IIQ_BASIC_PASSWORD: 'p' };

test('defaults to OAuth on loopback and trims the base URL', () => {
  expect(loadBrokerConfig(oauth)).toMatchObject({ IIQ_AUTH_MODE: 'oauth', BROKER_HOST: '127.0.0.1', IIQ_BASE_URL: 'http://localhost:8080/identityiq' });
});
test('requires OAuth credentials, treating empty values as missing', () => {
  expect(() => loadBrokerConfig({ ...oauth, IIQ_OAUTH_CLIENT_SECRET: '' })).toThrow(/IIQ_OAUTH_CLIENT_SECRET/);
});
test('allows Basic only when IIQ is local', () => {
  expect(loadBrokerConfig(basic).IIQ_AUTH_MODE).toBe('basic');
  expect(() => loadBrokerConfig({ ...basic, IIQ_BASE_URL: 'https://iiq.example.com/identityiq' })).toThrow(/basic is only allowed/);
});
test('refuses plain http to a remote IIQ', () => {
  expect(() => loadBrokerConfig({ ...oauth, IIQ_BASE_URL: 'http://iiq.example.com/identityiq' })).toThrow(/https/);
});
test('refuses to listen on the network', () => {
  expect(() => loadBrokerConfig({ ...oauth, BROKER_HOST: '0.0.0.0' })).toThrow(/loopback/);
});
test('error messages do not contain secret values', () => {
  try {
    loadBrokerConfig({ ...oauth, BROKER_HOST: '0.0.0.0' });
  } catch (e) {
    expect(String(e)).not.toContain('s3cret-value');
  }
});
test('diagnostics is optional, but a user needs a password', () => {
  expect(loadBrokerConfig({ ...oauth, IIQ_DIAG_USER: '' }).IIQ_DIAG_USER).toBeUndefined();
  expect(() => loadBrokerConfig({ ...oauth, IIQ_DIAG_USER: 'svc_mcp_diag' })).toThrow(/IIQ_DIAG_PASSWORD/);
});
test('the gateway needs its client secret and refuses IIQ credentials', () => {
  expect(() => loadGatewayConfig({})).toThrow(/GATEWAY_CLIENT_SECRET/);
  expect(loadGatewayConfig({ GATEWAY_CLIENT_SECRET: 'x' })).toMatchObject({ GATEWAY_HOST: '127.0.0.1', GATEWAY_RESOURCE: 'http://localhost:8090/mcp' });
  expect(() => loadGatewayConfig({ GATEWAY_CLIENT_SECRET: 'x', IIQ_OAUTH_CLIENT_SECRET: 's3cret-value' })).toThrow(/belongs in .env.broker/);
});
test('the gateway accepts plain http only on this machine', () => {
  for (const k of ['OIDC_ISSUER', 'BROKER_URL', 'GATEWAY_RESOURCE']) {
    expect(() => loadGatewayConfig({ GATEWAY_CLIENT_SECRET: 'x', [k]: 'http://example.com/x' })).toThrow(/https/);
  }
  expect(() => loadGatewayConfig({ GATEWAY_CLIENT_SECRET: 'x', GATEWAY_HOST: '0.0.0.0' })).toThrow(/loopback/);
});
