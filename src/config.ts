export interface Config {
  host: string;
  port: number;
  databaseUrl: string;
}

export function loadConfig(): Config {
  return {
    host: process.env.HOST ?? '0.0.0.0',
    port: Number.parseInt(process.env.PORT ?? '3000', 10),
    databaseUrl:
      process.env.DATABASE_URL ??
      'postgresql://postgres:postgres@localhost:5432/blotato_comments',
  };
}
