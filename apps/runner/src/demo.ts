import type { TapeIndexSite } from '@tapeverify/engine';
import { registry, tapeIndexSeed } from '@tapeverify/registry';
import { renderReport } from './samples.js';

console.log(renderReport(registry, tapeIndexSeed.records as TapeIndexSite[]));
