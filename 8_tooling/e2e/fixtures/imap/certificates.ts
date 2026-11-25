import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { domainToASCII } from 'node:url';

export interface ImapCertificate {
  certificate: string;
  key: string;
}

const validity = ['-days', '2', '-sha256'];

function openssl(...args: string[]) {
  execFileSync('openssl', args, { stdio: 'pipe' });
}

function generatePrivateKey(path: string) {
  openssl('genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', path);
}

function leafExtensions(host: string) {
  const address = host.replace(/^\[(.*)\]$/, '$1');
  const ipVersion = isIP(address);
  const dnsName = domainToASCII(address).replace(/\.$/, '');
  if (!ipVersion && !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i.test(dnsName)) {
    throw new Error(`Invalid IMAP certificate address: ${host}`);
  }
  const alternativeName = ipVersion ? `IP:${address}` : `DNS:${dnsName}`;
  return [
    'basicConstraints=critical,CA:FALSE',
    'keyUsage=critical,digitalSignature',
    'extendedKeyUsage=serverAuth',
    `subjectAltName=${alternativeName}`,
  ];
}

export function createTrustedImapCertificate(directory: string, host: string) {
  const authority = join(directory, 'imap-ca.pem');
  const authorityKey = join(directory, 'imap-ca-key.pem');
  const request = join(directory, 'imap-server.csr');
  const extensions = join(directory, 'imap-server-extensions.cnf');
  const certificate = join(directory, 'imap-server.pem');
  const key = join(directory, 'imap-server-key.pem');

  generatePrivateKey(authorityKey);
  openssl('req', '-new', '-x509', '-key', authorityKey, ...validity, '-subj', '/CN=AIMAP browser test CA',
    '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign',
    '-out', authority);
  generatePrivateKey(key);
  openssl('req', '-new', '-key', key, '-subj', '/CN=AIMAP browser test IMAP', '-out', request);
  writeFileSync(extensions, `${leafExtensions(host).join('\n')}\n`);
  openssl('x509', '-req', '-in', request, '-CA', authority, '-CAkey', authorityKey, '-CAcreateserial',
    ...validity, '-extfile', extensions, '-out', certificate);
  return { authority, certificate, key };
}

export function createUntrustedImapCertificate(directory: string, host: string): ImapCertificate {
  const certificate = join(directory, 'untrusted-imap.pem');
  const key = join(directory, 'untrusted-imap-key.pem');
  const extensions = leafExtensions(host).flatMap(extension => ['-addext', extension]);
  generatePrivateKey(key);
  openssl('req', '-new', '-x509', '-key', key, ...validity, ...extensions, '-subj', '/CN=AIMAP untrusted IMAP',
    '-out', certificate);
  return { certificate, key };
}
