import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import type { ConfigStatus } from '../../shared/types.js';

const ENV_PATH = path.resolve(process.cwd(), '.env');

export function loadEnv(): void {
  if (fs.existsSync(ENV_PATH)) {
    dotenv.config({ path: ENV_PATH, override: true });
  }
}

export function getApiKey(): string | null {
  loadEnv();
  const key = process.env.GEMINI_API_KEY?.trim();
  return key && key.length > 10 ? key : null;
}

export function getModelName(): string {
  loadEnv();
  return process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
}

export function getPort(): number {
  loadEnv();
  const parsed = Number(process.env.PORT || 3050);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3050;
}

export function maskApiKey(key: string | null): string | null {
  if (!key) return null;
  if (key.length <= 8) return '****';
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

export function getConfigStatus(): ConfigStatus {
  const key = getApiKey();
  return {
    configured: Boolean(key),
    maskedKey: maskApiKey(key),
    model: getModelName(),
    port: getPort(),
  };
}

export async function validateAndSaveApiKey(apiKey: string, model?: string): Promise<{ ok: boolean; error?: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed || trimmed.length < 15) {
    return { ok: false, error: 'Please enter a valid Google Gemini API key.' };
  }

  const chosenModel = model?.trim() || getModelName();

  // Validate against Google Gemini API
  try {
    const ai = new GoogleGenAI({ apiKey: trimmed });
    const response = await ai.models.generateContent({
      model: chosenModel,
      contents: 'Reply with OK',
    });
    if (!response || typeof response.text !== 'string') {
      return { ok: false, error: 'Gemini API returned an unexpected response.' };
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Gemini API key validation failed: ${message}` };
  }

  // Persist to local .env file only (never frontend storage)
  const existingLines = fs.existsSync(ENV_PATH)
    ? fs.readFileSync(ENV_PATH, 'utf-8').split(/\r?\n/)
    : [];

  const envMap = new Map<string, string>();
  for (const line of existingLines) {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith('#')) continue;
    const eqIdx = trimmedLine.indexOf('=');
    if (eqIdx > 0) {
      envMap.set(trimmedLine.slice(0, eqIdx).trim(), trimmedLine.slice(eqIdx + 1).trim());
    }
  }

  envMap.set('GEMINI_API_KEY', trimmed);
  envMap.set('GEMINI_MODEL', chosenModel);
  if (!envMap.has('PORT')) {
    envMap.set('PORT', String(getPort()));
  }

  const outLines = [
    '# ARIA Local Environment Configuration (Do NOT commit or expose to frontend)',
    ...Array.from(envMap.entries()).map(([k, v]) => `${k}=${v}`),
    '',
  ];
  fs.writeFileSync(ENV_PATH, outLines.join('\n'), 'utf-8');
  process.env.GEMINI_API_KEY = trimmed;
  process.env.GEMINI_MODEL = chosenModel;

  return { ok: true };
}
