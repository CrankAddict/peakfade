import { CHART } from './chart.js';
import { COACH } from './coach.js';
import { COMMON } from './common.js';
import { COUNTS } from './counts.js';
import { ERRORS } from './errors.js';
import { LOGBOOK } from './logbook.js';
import { OVERVIEW } from './overview.js';
import { PLAN } from './plan.js';
import { REPORT } from './report.js';
import { SHELL } from './shell.js';
import { SETTINGS } from './settings.js';
import { MEDICINES } from './medicines.js';
import { SOURCES } from './sources.js';
import { VALUES } from './values.js';
import { WELLNESS } from './wellness.js';

// English: the source language and every other language's fallback. A key starts with its
// file's area and names the meaning, so editing the text never changes the key.
export const EN=Object.freeze({...CHART,...COACH,...COMMON,...COUNTS,...ERRORS,...LOGBOOK,...OVERVIEW,...PLAN,...REPORT,...SHELL,...SETTINGS,...MEDICINES,...SOURCES,...VALUES,...WELLNESS});
