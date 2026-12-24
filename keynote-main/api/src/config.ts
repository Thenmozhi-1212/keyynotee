// Settings come from environment variables, never from the code (guide B1, B8).
// In development they are read from api/.env if it exists.
try {
  process.loadEnvFile();
} catch {
  /* no .env file: use the real environment */
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. See api/.env.example.`);
  return v;
}

export interface Config {
  databaseUrl: string;
  passSecret: string;
  port: number;
  cookieSecure: boolean;
  training: boolean;
}

export function loadConfig(): Config {
  const passSecret = required('PASS_SECRET');
  if (passSecret.length < 16) throw new Error('PASS_SECRET must be at least 16 characters.');
  return {
    databaseUrl: required('DATABASE_URL'),
    passSecret,
    port: Number(process.env.PORT ?? 3000),
    cookieSecure: process.env.COOKIE_SECURE !== 'false',
    training: process.env.TRAINING_MODE === 'true',
  };
}
