import type { PlatformCredentials } from '../platforms/social-platform-adapter.js';

export interface CredentialProvider {
  resolve(credentialRef: string): Promise<PlatformCredentials>;
}

/** Demo implementation only. A production implementation would resolve a
 * secret reference from AWS Secrets Manager, Vault, GCP Secret Manager, etc. */
export class EnvironmentCredentialProvider implements CredentialProvider {
  async resolve(credentialRef: string): Promise<PlatformCredentials> {
    const value = process.env[credentialRef];
    if (!value) {
      throw new Error(`Missing credential environment variable: ${credentialRef}`);
    }
    return { accessToken: value };
  }
}
