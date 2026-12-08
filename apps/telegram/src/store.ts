import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Lang } from '@tapeverify/engine';

export interface Store {
  getAuto(chatId: number): boolean;
  setAuto(chatId: number, on: boolean): void;
  getLang(chatId: number): Lang | null;
  setLang(chatId: number, lang: Lang): void;
}

interface Data {
  auto: Record<string, boolean>;
  lang: Record<string, Lang>;
}

function empty(): Data {
  return { auto: {}, lang: {} };
}

export function memoryStore(): Store {
  const data = empty();
  return {
    getAuto: (id) => data.auto[String(id)] === true,
    setAuto: (id, on) => {
      data.auto[String(id)] = on;
    },
    getLang: (id) => data.lang[String(id)] ?? null,
    setLang: (id, lang) => {
      data.lang[String(id)] = lang;
    },
  };
}

export function fileStore(dir: string): Store {
  const file = path.join(dir, 'telegram.json');
  const read = (): Data => {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<Data>;
      return { auto: parsed.auto ?? {}, lang: parsed.lang ?? {} };
    } catch {
      return empty();
    }
  };
  const write = (data: Data) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  };
  return {
    getAuto(id) {
      return read().auto[String(id)] === true;
    },
    setAuto(id, on) {
      const data = read();
      data.auto[String(id)] = on;
      write(data);
    },
    getLang(id) {
      return read().lang[String(id)] ?? null;
    },
    setLang(id, lang) {
      const data = read();
      data.lang[String(id)] = lang;
      write(data);
    },
  };
}
