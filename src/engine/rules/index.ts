import type { Rule } from '../context.ts';
import { configRules } from './config.ts';
import { exitRules } from './exits.ts';
import { imageRules } from './images.ts';
import { platformRules } from './platform.ts';
import { probeRules } from './probes.ts';
import { schedulingRules } from './scheduling.ts';

export const rules: Rule[] = [...exitRules, ...imageRules, ...configRules, ...probeRules, ...schedulingRules, ...platformRules];
