import { COMMON } from './common.js';
import { SHELL } from './shell.js';
import { SETTINGS } from './settings.js';
import { MEDICINES } from './medicines.js';

// English: the source language and every other language's fallback. A key starts with its
// file's area and names the meaning, so editing the text never changes the key.
export const EN=Object.freeze({...COMMON,...SHELL,...SETTINGS,...MEDICINES});
